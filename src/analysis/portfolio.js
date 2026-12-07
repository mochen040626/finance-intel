import { db } from '../db.js';
import { getQuotes } from '../services.js';
import { currencyOfSymbol, displayCode } from '../symbols.js';
import { convertToCny, getFxRates } from './fx.js';
import { cashBalances, getPortfolio, listCashFlows } from './ledger.js';
import { round, toBeijing } from '../utils.js';

export function listTrades(limit = 200, portfolioId = null) {
  const rows = portfolioId
    ? db
        .prepare('SELECT * FROM trades WHERE portfolio_id = ? ORDER BY trade_date DESC, id DESC LIMIT ?')
        .all(Number(portfolioId), Math.max(1, Number(limit) || 200))
    : db.prepare('SELECT * FROM trades ORDER BY trade_date DESC, id DESC LIMIT ?').all(Math.max(1, Number(limit) || 200));
  return rows.map(mapTrade);
}

export function mapTrade(r) {
  return {
    id: r.id,
    code: r.code,
    displayCode: displayCode(r.code),
    currency: currencyOfSymbol(r.code),
    name: r.name,
    side: r.side,
    price: r.price,
    qty: r.qty,
    fee: r.fee || 0,
    tradeDate: r.trade_date,
    note: r.note || '',
    portfolioId: r.portfolio_id ?? 1,
    createdAt: r.created_at,
  };
}

export function addTrade({ code, name, side, price, qty, fee = 0, tradeDate, note = '', portfolioId = 1 }) {
  if (!getPortfolio(portfolioId)) throw new Error('组合不存在');
  const createdAt = toBeijing();
  const r = db
    .prepare('INSERT INTO trades(code, name, side, price, qty, fee, trade_date, note, created_at, portfolio_id) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(
      String(code),
      name || '',
      side,
      Number(price),
      Number(qty),
      Number(fee) || 0,
      tradeDate || createdAt.slice(0, 10),
      note,
      createdAt,
      Number(portfolioId) || 1,
    );
  return Number(r.lastInsertRowid);
}

export function deleteTrade(id) {
  return Number(db.prepare('DELETE FROM trades WHERE id = ?').run(Number(id)).changes || 0);
}

export function computePositions(trades) {
  const sorted = [...trades].sort((a, b) => (a.tradeDate + String(a.id).padStart(10, '0') < b.tradeDate + String(b.id).padStart(10, '0') ? -1 : 1));
  const map = new Map();
  for (const t of sorted) {
    const code = t.code;
    if (!map.has(code)) {
      map.set(code, {
        code,
        name: t.name || '',
        qty: 0,
        avgCost: 0,
        costBasis: 0,
        realized: 0,
        buyQty: 0,
        sellQty: 0,
        fees: 0,
        tradeCount: 0,
        firstTrade: t.tradeDate,
        lastTrade: t.tradeDate,
      });
    }
    const p = map.get(code);
    if (t.name) p.name = p.name || t.name;
    p.tradeCount += 1;
    p.fees += Number(t.fee) || 0;
    p.lastTrade = t.tradeDate;
    if (t.side === 'buy') {
      p.buyQty += t.qty;
      p.costBasis += t.price * t.qty + (Number(t.fee) || 0);
      p.qty += t.qty;
      p.avgCost = p.qty > 0 ? p.costBasis / p.qty : 0;
    } else {
      const sellQty = Math.min(p.qty, t.qty);
      p.realized += (t.price - p.avgCost) * sellQty - (Number(t.fee) || 0);
      p.qty -= sellQty;
      p.sellQty += sellQty;
      p.costBasis = p.avgCost * p.qty;
      if (p.qty <= 1e-8) {
        p.qty = 0;
        p.costBasis = 0;
      }
    }
  }
  return [...map.values()];
}

export async function portfolioSummary({ portfolioId = 1 } = {}) {
  const portfolio = getPortfolio(portfolioId);
  if (!portfolio) throw new Error('组合不存在');
  const trades = db.prepare('SELECT * FROM trades WHERE portfolio_id = ? ORDER BY trade_date ASC, id ASC').all(Number(portfolioId));
  const flows = listCashFlows(portfolioId, 1000);
  const positions = computePositions(trades);
  const open = positions.filter((p) => p.qty > 0);
  const quotes = await getQuotes(open.map((p) => p.code));
  const cashRaw = cashBalances(trades, flows);
  const currencies = new Set([...positions.map((p) => currencyOfSymbol(p.code)), ...cashRaw.map((c) => c.currency)]);
  const fx = currencies.size === 1 && currencies.has('CNY') ? { rates: { CNY: 1 }, source: null, at: 0 } : await getFxRates();
  const warnings = [];
  let marketValue = 0;
  let costBasis = 0;
  let dayPnl = 0;
  let fxMissing = false;
  const enriched = open.map((p) => {
    const q = quotes.get(p.code);
    const currency = q?.currency || currencyOfSymbol(p.code);
    const price = q?.price ?? p.avgCost;
    const value = price * p.qty;
    const pnl = (price - p.avgCost) * p.qty;
    const today = q?.prevClose != null ? (price - q.prevClose) * p.qty : 0;
    const valueCny = convertToCny(value, currency, fx.rates);
    const costCny = convertToCny(p.costBasis, currency, fx.rates);
    const pnlCny = convertToCny(pnl, currency, fx.rates);
    const todayCny = convertToCny(today, currency, fx.rates);
    if (currency !== 'CNY' && valueCny === null) fxMissing = true;
    if (valueCny !== null) marketValue += valueCny;
    if (costCny !== null) costBasis += costCny;
    if (todayCny !== null) dayPnl += todayCny;
    return {
      ...p,
      name: q?.name || p.name,
      displayCode: q?.displayCode || displayCode(p.code),
      currency,
      fxRate: currency === 'CNY' ? 1 : fx.rates[currency] ?? null,
      price,
      changePct: q?.changePct ?? null,
      prevClose: q?.prevClose ?? null,
      industry: q?.industry || null,
      marketValue: round(value, 2),
      marketValueCny: valueCny === null ? null : round(valueCny, 2),
      costBasisCny: costCny === null ? null : round(costCny, 2),
      pnl: round(pnl, 2),
      pnlCny: pnlCny === null ? null : round(pnlCny, 2),
      pnlPct: p.costBasis ? round((pnl / p.costBasis) * 100, 2) : null,
      todayPnl: round(today, 2),
      todayPnlCny: todayCny === null ? null : round(todayCny, 2),
      quoteTime: q?.cached ? '缓存' : '实时',
    };
  });
  enriched.sort((a, b) => (b.marketValueCny ?? 0) - (a.marketValueCny ?? 0));
  let realized = 0;
  for (const p of positions) {
    const cur = currencyOfSymbol(p.code);
    const cny = convertToCny(p.realized, cur, fx.rates);
    if (cny === null) fxMissing = true;
    else realized += cny;
  }
  const unrealized = enriched.reduce((a, p) => a + (p.pnlCny ?? 0), 0);
  const cashItems = cashRaw.map((c) => {
    const cny = convertToCny(c.balance, c.currency, fx.rates);
    return {
      ...c,
      fxRate: c.currency === 'CNY' ? 1 : fx.rates[c.currency] ?? null,
      balanceCny: cny === null ? null : round(cny, 2),
      deposits: round(c.deposits, 2),
      withdrawals: round(c.withdrawals, 2),
      buyCost: round(c.buyCost, 2),
      sellProceeds: round(c.sellProceeds, 2),
      fees: round(c.fees, 2),
    };
  });
  const cashMissingFx = cashItems.some((c) => c.balanceCny === null);
  const cashTotal = cashItems.reduce((a, c) => a + (c.balanceCny ?? 0), 0);
  let netDeposits = 0;
  for (const f of flows) {
    const cny = convertToCny(f.amount, f.currency, fx.rates);
    if (cny !== null) netDeposits += cny;
  }
  if (fxMissing) warnings.push('部分非人民币持仓缺少汇率，已排除在折算合计之外');
  if (cashMissingFx) warnings.push('部分现金缺少汇率，已排除在现金合计之外');
  if (cashItems.some((c) => c.balance < -0.01)) {
    const detail = cashItems.filter((c) => c.balance < -0.01).map((c) => `${c.currency} ${round(c.balance, 2)}`).join('、');
    warnings.push(`现金余额为负（${detail}），请补录入金/出金或核对交易`);
  }
  if (!flows.length && open.length) warnings.push('未记录入金/出金，现金账户不完整；TWR/MWR 需要现金流水');
  const byIndustry = new Map();
  for (const p of enriched) {
    const key = p.industry || '其他';
    byIndustry.set(key, (byIndustry.get(key) || 0) + (p.marketValueCny ?? 0));
  }
  const equity = marketValue + cashTotal;
  const allocation = enriched.map((p) => ({
    code: p.code,
    name: p.name,
    weight: marketValue ? ((p.marketValueCny ?? 0) / marketValue) * 100 : 0,
    equityWeight: equity ? ((p.marketValueCny ?? 0) / equity) * 100 : 0,
    industry: p.industry,
  }));
  const industries = [...byIndustry.entries()]
    .map(([name, value]) => ({ name, value: round(value, 2), weight: marketValue ? (value / marketValue) * 100 : 0 }))
    .sort((a, b) => b.value - a.value);
  if (allocation[0] && allocation[0].weight > 35) warnings.push(`单一标的 ${allocation[0].name} 占比 ${allocation[0].weight.toFixed(0)}%，集中度偏高`);
  if (industries[0] && industries[0].weight > 50) warnings.push(`行业 ${industries[0].name} 占比 ${industries[0].weight.toFixed(0)}%，行业集中`);
  const top3 = allocation.slice(0, 3).reduce((a, p) => a + p.weight, 0);
  if (top3 > 70 && allocation.length > 3) warnings.push(`前三大持仓合计 ${top3.toFixed(0)}%，分散度不足`);
  if (enriched.length >= 8 && top3 > 65) warnings.push('持仓数量较多但权重集中，注意精简');
  const losers = enriched.filter((p) => p.pnlPct !== null && p.pnlPct < -10);
  if (losers.length) warnings.push(`${losers.map((p) => p.name).join('、')} 浮亏超过10%，检查止损纪律`);
  return {
    portfolio,
    positions: enriched,
    closed: positions.filter((p) => p.qty <= 0 && p.tradeCount > 0),
    cash: {
      tracked: flows.length > 0,
      items: cashItems,
      totalCny: round(cashTotal, 2),
      missingFx: cashMissingFx,
      netDepositsCny: round(netDeposits, 2),
    },
    totals: {
      currency: 'CNY',
      portfolioId: Number(portfolioId),
      costBasis: round(costBasis, 2),
      marketValue: round(marketValue, 2),
      cash: round(cashTotal, 2),
      equity: round(equity, 2),
      cashWeight: equity ? round((cashTotal / equity) * 100, 2) : null,
      unrealized: round(unrealized, 2),
      realized: round(realized, 2),
      totalPnl: round(unrealized + realized, 2),
      totalPnlPct: costBasis ? round(((unrealized + realized) / costBasis) * 100, 2) : null,
      dayPnl: round(dayPnl, 2),
      netDeposits: round(netDeposits, 2),
      positionCount: enriched.length,
      mixedCurrency: currencies.size > 1 || (currencies.size === 1 && !currencies.has('CNY')),
      fx: currencies.size === 1 && currencies.has('CNY') ? null : { source: fx.source, rates: fx.rates, at: fx.at },
    },
    allocation,
    industries,
    warnings,
    updatedAt: toBeijing(),
  };
}

export function positionForCode(code, positions) {
  return positions.find((p) => p.code === String(code) && p.qty > 0) || null;
}
