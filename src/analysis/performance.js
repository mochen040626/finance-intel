import { getKlineCached } from '../services.js';
import { currencyOfSymbol } from '../symbols.js';
import { getFxRates } from './fx.js';
import { benchmarkForPositions, marketOfSymbol } from './benchmark.js';
import { cashBalances, convertAt, getFxHistory, listCashFlows, twrFromDaily, xirr } from './ledger.js';
import { bjDate, daysAgoBj, mapLimit, round } from '../utils.js';
import { db } from '../db.js';

function closeOn(data, date) {
  let hit = null;
  for (const row of data || []) {
    if (row.date <= date) hit = row.close;
    else break;
  }
  return hit;
}

function spanDays(a, b) {
  const t1 = Date.parse(`${a}T00:00:00Z`);
  const t2 = Date.parse(`${b}T00:00:00Z`);
  return Number.isFinite(t1) && Number.isFinite(t2) ? Math.max(1, Math.round((t2 - t1) / 86400000)) : null;
}

/**
 * 组合收益：TWR（时间加权）+ MWR（XIRR）+ 合成基准。
 * 口径：外部现金流只含 cash_flows；买卖视为组合内部资金变动。缺历史汇率时回退当前汇率并明确告警。
 */
export async function portfolioPerformance(portfolio, { days = 180, benchmarkWeights = 'current' } = {}) {
  const nDays = Math.max(30, Math.min(730, Number(days) || 180));
  const historicalBenchmark = benchmarkWeights === 'historical';
  const trades = db.prepare('SELECT * FROM trades WHERE portfolio_id = ? ORDER BY trade_date ASC, id ASC').all(Number(portfolio.totals.portfolioId));
  const flows = listCashFlows(portfolio.totals.portfolioId, 1000);
  const warnings = [];
  if (!portfolio.positions.length && !flows.length) {
    return { available: false, reason: '组合暂无持仓与现金流水，无法计算收益', warnings, cash: portfolio.cash };
  }
  const currencies = new Set([
    ...portfolio.positions.map((p) => p.currency || currencyOfSymbol(p.code)),
    ...flows.map((f) => f.currency),
  ]);
  const currentRates = portfolio.totals.fx?.rates || (await getFxRates()).rates;
  const fxHistories = new Map();
  for (const cur of currencies) {
    if (cur === 'CNY') continue;
    const h = await getFxHistory(cur, { days: nDays + 60 });
    fxHistories.set(cur, h);
    if (!h.available) warnings.push(`${cur} 历史汇率不可用，已回退当前汇率`);
    else if (h.source === 'cache-stale') warnings.push(`${cur} 历史汇率使用过期缓存`);
  }
  const klines = await mapLimit(portfolio.positions, 3, async (pos) => {
    try {
      const { data } = await getKlineCached(pos.code, { limit: Math.min(800, nDays + 120) });
      return { code: pos.code, name: pos.name, data };
    } catch {
      return { code: pos.code, name: pos.name, data: [], error: true };
    }
  });
  for (const k of klines) if (!k.data.length) warnings.push(`${k.name} 历史行情不可用，未纳入收益序列`);
  const klineMap = new Map(klines.filter((k) => k.data.length).map((k) => [k.code, k.data]));
  const start = daysAgoBj(nDays);
  const end = bjDate();
  const activityDates = [...trades.map((t) => t.trade_date), ...flows.map((f) => f.date)]
    .filter((d) => d >= start && d <= end)
    .sort();
  const effectiveStart = activityDates[0] || start;
  const dateSet = new Set([end]);
  for (const data of klineMap.values()) {
    for (const row of data) if (row.date >= effectiveStart && row.date <= end) dateSet.add(row.date);
  }
  for (const f of flows) if (f.date >= effectiveStart && f.date <= end) dateSet.add(f.date);
  let dates = [...dateSet].sort();
  if (dates.length < 20) {
    return { available: false, reason: `共同日期不足（${dates.length} 天），收益序列不可用`, warnings, cash: portfolio.cash };
  }
  const values = [];
  const externalFlows = [];
  const usedDates = [];
  const weightsByDate = new Map();
  const fxFallback = new Set();
  for (const date of dates) {
    const tradesUpTo = trades.filter((t) => t.trade_date <= date);
    const flowsUpTo = flows.filter((f) => f.date <= date);
    const qtyByCode = new Map();
    for (const t of tradesUpTo) {
      qtyByCode.set(t.code, (qtyByCode.get(t.code) || 0) + (t.side === 'buy' ? Number(t.qty) : -Number(t.qty)));
    }
    let marketCny = 0;
    let ok = true;
    const byMarket = {};
    for (const [code, qty] of qtyByCode) {
      if (qty <= 1e-9) continue;
      const data = klineMap.get(code);
      const close = data ? closeOn(data, date) : null;
      if (!(close > 0)) {
        ok = false;
        break;
      }
      const cur = currencyOfSymbol(code);
      const conv = convertAt(close * qty, cur, date, { history: fxHistories.get(cur)?.rows || [], currentRates });
      if (conv.value === null) {
        ok = false;
        break;
      }
      if (!conv.exact) fxFallback.add(cur);
      marketCny += conv.value;
      const market = marketOfSymbol(code);
      if (market) byMarket[market] = (byMarket[market] || 0) + conv.value;
    }
    if (!ok) continue;
    const riskyTotal = Object.values(byMarket).reduce((a, b) => a + b, 0);
    if (riskyTotal > 0) {
      weightsByDate.set(date, Object.fromEntries(Object.entries(byMarket).map(([m, v]) => [m, v / riskyTotal])));
    }
    const cash = cashBalances(tradesUpTo, flowsUpTo);
    let cashCny = 0;
    for (const item of cash) {
      const conv = convertAt(item.balance, item.currency, date, { history: fxHistories.get(item.currency)?.rows || [], currentRates });
      if (conv.value === null) {
        ok = false;
        break;
      }
      if (!conv.exact) fxFallback.add(item.currency);
      cashCny += conv.value;
    }
    if (!ok) continue;
    let flowCny = 0;
    for (const f of flows.filter((x) => x.date === date)) {
      const conv = convertAt(f.amount, f.currency, date, { history: fxHistories.get(f.currency)?.rows || [], currentRates });
      if (conv.value !== null) flowCny += conv.value;
      if (!conv.exact) fxFallback.add(f.currency);
    }
    values.push(marketCny + cashCny);
    externalFlows.push(flowCny);
    usedDates.push(date);
  }
  if (fxFallback.size) warnings.push(`历史汇率缺失，以下币种使用当前汇率回退：${[...fxFallback].join('、')}`);
  if (usedDates.length < 20) {
    return { available: false, reason: `可估值日期不足（${usedDates.length} 天），收益序列不可用`, warnings, cash: portfolio.cash };
  }
  const twr = twrFromDaily({ values, flows: externalFlows });
  if (!twr.available) warnings.push(twr.reason);
  const finalValue = values[values.length - 1];
  const cashNegative = portfolio.cash.totalCny < -0.01;
  if (cashNegative && !flows.length) warnings.push('现金为负且未记录入金，TWR 按未注资口径计算，仅供参考');
  let mwr = { available: false, reason: '未记录入金/出金，无法计算资金加权收益' };
  if (flows.length) {
    const cf = [];
    let missing = false;
    for (const f of flows) {
      const conv = convertAt(f.amount, f.currency, f.date, { history: fxHistories.get(f.currency)?.rows || [], currentRates });
      if (conv.value === null) {
        missing = true;
        continue;
      }
      cf.push({ date: f.date, amount: -conv.value });
    }
    if (missing) warnings.push('部分入金/出金缺少汇率，MWR 可能不准确');
    if (finalValue > 0) {
      cf.push({ date: usedDates[usedDates.length - 1], amount: finalValue });
      const rate = xirr(cf);
      if (rate === null) mwr = { available: false, reason: 'XIRR 无解（现金流方向或数值异常）' };
      else mwr = { available: true, value: round(rate * 100, 2) };
    } else {
      mwr = { available: false, reason: '期末权益非正，无法计算 MWR' };
    }
  }
  const span = spanDays(usedDates[0], usedDates[usedDates.length - 1]);
  const annualized = twr.available && span && 1 + twr.twr > 0 ? round((Math.pow(1 + twr.twr, 365 / span) - 1) * 100, 2) : null;
  let benchmark = { available: false, reason: '基准不可用' };
  try {
    const bm = await benchmarkForPositions(portfolio.positions, {
      dates: usedDates,
      valueOf: (p) => p.marketValueCny ?? 0,
      weightsAt: historicalBenchmark ? (date) => weightsByDate.get(date) || null : null,
    });
    if (bm.available) {
      const benchReturn = round((bm.return || 0) * 100, 2);
      const excess = twr.available ? round((twr.twr - bm.return) * 100, 2) : null;
      benchmark = {
        available: true,
        label: bm.label,
        components: bm.components,
        return: benchReturn,
        excess,
        weightsMode: bm.weightsMode || (historicalBenchmark ? 'historical' : 'current'),
        warnings: bm.warnings,
      };
      if (bm.warnings?.length) warnings.push(...bm.warnings);
    } else {
      benchmark = bm;
    }
  } catch (err) {
    benchmark = { available: false, reason: err.message };
  }
  const step = Math.max(1, Math.floor(values.length / 120));
  const series = [];
  for (let i = 0; i < usedDates.length; i += step) series.push({ date: usedDates[i], value: round(values[i], 2) });
  if (series[series.length - 1]?.date !== usedDates[usedDates.length - 1]) {
    series.push({ date: usedDates[usedDates.length - 1], value: round(values[values.length - 1], 2) });
  }
  return {
    available: twr.available,
    reason: twr.available ? null : twr.reason,
    portfolioId: portfolio.totals.portfolioId,
    period: { from: usedDates[0], to: usedDates[usedDates.length - 1], days: usedDates.length },
    twr: { available: twr.available, value: twr.available ? round(twr.twr * 100, 2) : null, annualized, dailyCount: twr.days || 0 },
    mwr: mwr.available ? { ...mwr } : mwr,
    benchmark,
    cash: portfolio.cash,
    equity: portfolio.totals.equity,
    finalValue: round(finalValue, 2),
    series,
    warnings,
    formula: {
      twr: '日收益 = (V_t - 外部现金流_t) / V_{t-1} - 1，连乘；外部现金流只含入金/出金',
      mwr: 'XIRR：入金为负、出金与期末权益为正，按实际天数/365 折现',
      benchmark: historicalBenchmark
        ? '按每日持仓市值权重合成基准（历史权重）；缺失基准时剔除并重新归一化'
        : '按当前持仓市值加权合成基准；缺失市场基准时剔除并重新归一化',
    },
  };
}
