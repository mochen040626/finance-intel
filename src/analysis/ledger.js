import { db } from '../db.js';
import { kline } from '../sources/eastmoney.js';
import { currencyOfSymbol, isAShareSymbol } from '../symbols.js';
import { bjDate, daysAgoBj, round, toBeijing } from '../utils.js';

const CURRENCIES = new Set(['CNY', 'USD', 'HKD']);
const FX_PAIR = { USD: 'USDCNH', HKD: 'HKDCNH' };
const FX_SECID = { USD: '133.USDCNH', HKD: '133.HKDCNH' };
const FX_TTL_MS = 6 * 3600 * 1000;

export function listPortfolios() {
  return db
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM trades t WHERE t.portfolio_id = p.id) AS tradeCount,
        (SELECT COUNT(*) FROM cash_flows c WHERE c.portfolio_id = p.id) AS flowCount
       FROM portfolios p ORDER BY p.id ASC`,
    )
    .all()
    .map(mapPortfolio);
}

export function mapPortfolio(r) {
  return {
    id: r.id,
    name: r.name,
    baseCurrency: r.base_currency,
    createdAt: r.created_at,
    tradeCount: r.tradeCount ?? undefined,
    flowCount: r.flowCount ?? undefined,
  };
}

export function getPortfolio(id = 1) {
  const row = db.prepare('SELECT * FROM portfolios WHERE id = ?').get(Number(id));
  return row ? mapPortfolio(row) : null;
}

export function createPortfolio(name, baseCurrency = 'CNY') {
  const n = String(name || '').trim();
  if (n.length < 1 || n.length > 40) throw new Error('组合名称长度需在 1-40 字之间');
  if (!CURRENCIES.has(String(baseCurrency))) throw new Error('baseCurrency 仅支持 CNY / USD / HKD');
  const exists = db.prepare('SELECT 1 FROM portfolios WHERE name = ?').get(n);
  if (exists) throw new Error('组合名称已存在');
  const r = db
    .prepare('INSERT INTO portfolios(name, base_currency, created_at) VALUES(?, ?, ?)')
    .run(n, String(baseCurrency), toBeijing());
  return getPortfolio(Number(r.lastInsertRowid));
}

export function deletePortfolio(id) {
  const pid = Number(id);
  if (pid === 1) throw new Error('默认组合不能删除');
  const p = getPortfolio(pid);
  if (!p) throw new Error('组合不存在');
  if (p.tradeCount > 0 || p.flowCount > 0) throw new Error('组合内仍有交易或资金流水，不能删除');
  db.prepare('DELETE FROM allocation_targets WHERE portfolio_id = ?').run(pid);
  db.prepare('DELETE FROM portfolios WHERE id = ?').run(pid);
  return 1;
}

export function mapCashFlow(r) {
  return {
    id: r.id,
    portfolioId: r.portfolio_id,
    date: r.date,
    currency: r.currency,
    amount: r.amount,
    note: r.note || '',
    createdAt: r.created_at,
  };
}

export function listCashFlows(portfolioId = 1, limit = 200) {
  return db
    .prepare('SELECT * FROM cash_flows WHERE portfolio_id = ? ORDER BY date ASC, id ASC LIMIT ?')
    .all(Number(portfolioId), Math.max(1, Math.min(1000, Number(limit) || 200)))
    .map(mapCashFlow);
}

export function addCashFlow({ portfolioId = 1, date, currency = 'CNY', amount, note = '' }) {
  const pid = Number(portfolioId) || 1;
  if (!getPortfolio(pid)) throw new Error('组合不存在');
  if (!CURRENCIES.has(String(currency))) throw new Error('currency 仅支持 CNY / USD / HKD');
  const d = String(date || bjDate()).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('date 必须是 YYYY-MM-DD');
  const a = Number(amount);
  if (!Number.isFinite(a) || a === 0) throw new Error('amount 必须是非零数字（正数入金，负数出金）');
  const r = db
    .prepare('INSERT INTO cash_flows(portfolio_id, date, currency, amount, note, created_at) VALUES(?, ?, ?, ?, ?, ?)')
    .run(pid, d, String(currency), a, String(note || ''), toBeijing());
  return mapCashFlow(db.prepare('SELECT * FROM cash_flows WHERE id = ?').get(Number(r.lastInsertRowid)));
}

export function deleteCashFlow(id) {
  return Number(db.prepare('DELETE FROM cash_flows WHERE id = ?').run(Number(id)).changes || 0);
}

export function cashBalances(trades, flows) {
  const by = new Map();
  const get = (currency) => {
    if (!by.has(currency)) by.set(currency, { currency, deposits: 0, withdrawals: 0, buyCost: 0, sellProceeds: 0, fees: 0, balance: 0 });
    return by.get(currency);
  };
  for (const f of flows) {
    const b = get(f.currency);
    if (f.amount >= 0) b.deposits += f.amount;
    else b.withdrawals += Math.abs(f.amount);
    b.balance += f.amount;
  }
  for (const t of trades) {
    const b = get(currencyOfSymbol(t.code));
    const amount = Number(t.price) * Number(t.qty);
    const fee = Number(t.fee) || 0;
    b.fees += fee;
    if (t.side === 'buy') {
      b.buyCost += amount + fee;
      b.balance -= amount + fee;
    } else {
      b.sellProceeds += amount - fee;
      b.balance += amount - fee;
    }
  }
  return [...by.values()].map((b) => ({ ...b, balance: round(b.balance, 2) }));
}

export async function getFxHistory(currency, { days = 400, force = false } = {}) {
  const cur = String(currency || 'CNY');
  if (cur === 'CNY') return { available: true, currency: 'CNY', rows: [{ date: bjDate(), rate: 1 }], source: 'fixed' };
  const pair = FX_PAIR[cur];
  if (!pair) return { available: false, currency: cur, rows: [], reason: `不支持 ${cur} 历史汇率` };
  const cutoff = daysAgoBj(days);
  const read = () => db.prepare('SELECT date, rate FROM fx_history WHERE pair = ? AND date >= ? ORDER BY date ASC').all(pair, cutoff);
  const cached = read();
  const last = db.prepare('SELECT MAX(updated_at) AS m FROM fx_history WHERE pair = ?').get(pair)?.m;
  const fresh = last && Date.now() - Date.parse(String(last).replace(' ', 'T') + '+08:00') < FX_TTL_MS;
  if (!force && fresh && cached.length >= 20) return { available: true, currency: cur, rows: cached, source: 'cache' };
  try {
    const data = await kline({ secid: FX_SECID[cur] }, { period: 101, adjust: 0, limit: Math.min(800, Math.max(60, days)) });
    if (data.length) {
      const now = toBeijing();
      const stmt = db.prepare(
        'INSERT INTO fx_history(pair, date, rate, source, updated_at) VALUES(?, ?, ?, ?, ?) ON CONFLICT(pair, date) DO UPDATE SET rate = excluded.rate, source = excluded.source, updated_at = excluded.updated_at',
      );
      db.exec('BEGIN');
      try {
        for (const d of data) stmt.run(pair, d.date, d.close, 'eastmoney', now);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return { available: true, currency: cur, rows: read(), source: 'eastmoney' };
    }
  } catch {
    // 回退缓存
  }
  if (cached.length) return { available: true, currency: cur, rows: cached, source: 'cache-stale' };
  return { available: false, currency: cur, rows: [], reason: `${cur}/CNH 历史汇率不可用` };
}

export function rateOn(rows, date) {
  let hit = null;
  for (const row of rows) {
    if (row.date <= date) hit = row;
    else break;
  }
  return hit ? hit.rate : null;
}

export function convertAt(amount, currency, date, { history = [], currentRates = {} } = {}) {
  const cur = currency || 'CNY';
  if (cur === 'CNY') return { value: Number(amount), rate: 1, exact: true, source: 'fixed' };
  const rate = rateOn(history, date);
  if (rate) return { value: Number(amount) * rate, rate, exact: true, source: 'history' };
  const fallback = Number(currentRates[cur]);
  if (fallback > 0) return { value: Number(amount) * fallback, rate: fallback, exact: false, source: 'current-fallback' };
  return { value: null, rate: null, exact: false, source: 'missing' };
}

/**
 * 时间加权收益：日收益 = (V_t - 外部现金流_t) / V_{t-1} - 1，再连乘。
 * values/flows 必须是同一日期序列；外部现金流只含入金/出金，不含买卖。
 */
export function twrFromDaily({ values, flows }) {
  let product = 1;
  let prev = null;
  let days = 0;
  const daily = [];
  for (let i = 0; i < values.length; i++) {
    const v = Number(values[i]);
    const f = Number(flows[i]) || 0;
    if (prev === null) {
      prev = v;
      daily.push({ index: i, value: v, return: null });
      continue;
    }
    if (!Number.isFinite(v) || !(prev > 0)) return { available: false, reason: '组合净值出现非正值，TWR 不可用', daily };
    const r = (v - f) / prev - 1;
    if (!Number.isFinite(r) || r <= -1) return { available: false, reason: '日收益异常，TWR 不可用', daily };
    product *= 1 + r;
    days++;
    daily.push({ index: i, value: v, flow: f, return: r });
    prev = v;
  }
  if (!days) return { available: false, reason: '样本不足，TWR 不可用', daily };
  return { available: true, twr: product - 1, days, daily };
}

/**
 * 资金加权收益（XIRR）。flows 为投资者视角：入金为负、出金/期末价值为正。
 */
export function xirr(flows, { guess = 0.1 } = {}) {
  const list = (flows || []).filter((f) => Number.isFinite(Number(f.amount))).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (list.length < 2) return null;
  const t0 = Date.parse(`${list[0].date}T00:00:00Z`);
  if (!Number.isFinite(t0)) return null;
  const npv = (r) =>
    list.reduce((a, f) => a + Number(f.amount) / Math.pow(1 + r, (Date.parse(`${f.date}T00:00:00Z`) - t0) / 86400000 / 365), 0);
  let lo = -0.9999;
  let hi = 10;
  let flo = npv(lo);
  let fhi = npv(hi);
  if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo * fhi > 0) {
    let g = Number(guess) || 0.1;
    for (let i = 0; i < 20; i++) {
      const f = npv(g);
      if (Number.isFinite(f) && Math.abs(f) < 1e-7) return g;
      g = g > 0 ? g / 2 : g - 0.1;
    }
    return null;
  }
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const f = npv(mid);
    if (Math.abs(f) < 1e-7) return mid;
    if (f * flo <= 0) {
      hi = mid;
      fhi = f;
    } else {
      lo = mid;
      flo = f;
    }
  }
  return (lo + hi) / 2;
}

function marketOfCode(code) {
  const s = String(code || '');
  if (isAShareSymbol(s)) return 'A';
  if (/^116\./.test(s)) return 'HK';
  if (/^(105|106|107|153)\./.test(s)) return 'US';
  return null;
}

function feeForAction(market, action, amountCny, fees) {
  if (!fees) return 0;
  const bps =
    action === 'buy'
      ? Number(fees.buyBps) || 0
      : (Number(fees.sellBps) || 0) + (Number(fees.sellTaxBps) || 0);
  const minFee = Math.max(0, Number(fees.minFeeCny) || 0);
  if (!(bps > 0) && !(minFee > 0)) return 0;
  return round(Math.max(minFee, (amountCny * bps) / 10000), 2);
}

/**
 * 权重上限：单票与行业。超限部分优先按现有权重比例分给未超限标的；仍分不完的部分留作现金。
 * weights 为 0-1 的小数，返回同样口径。
 */
export function applyWeightCaps({ weights, industries = {}, maxWeightPct = 0, maxIndustryWeightPct = 0 }) {
  const out = new Map([...weights.entries()].filter(([, w]) => w > 0));
  const warnings = [];
  const maxW = Number(maxWeightPct) > 0 && Number(maxWeightPct) < 100 ? Number(maxWeightPct) / 100 : null;
  const maxI = Number(maxIndustryWeightPct) > 0 && Number(maxIndustryWeightPct) < 100 ? Number(maxIndustryWeightPct) / 100 : null;
  if (!maxW && !maxI) return { weights: out, warnings, cashWeight: 0 };
  const industryOf = (code) => industries[code] || '其他';
  for (let iter = 0; iter < 20; iter++) {
    let freed = 0;
    const recipients = [];
    if (maxW) {
      for (const [code, w] of out) {
        if (w > maxW + 1e-12) {
          freed += w - maxW;
          out.set(code, maxW);
        }
      }
    }
    if (maxI) {
      const sums = new Map();
      for (const [code, w] of out) sums.set(industryOf(code), (sums.get(industryOf(code)) || 0) + w);
      for (const [industry, sum] of sums) {
        if (sum <= maxI + 1e-12) continue;
        const scale = maxI / sum;
        for (const [code, w] of out) {
          if (industryOf(code) !== industry) continue;
          out.set(code, w * scale);
        }
        freed += sum - maxI;
      }
    }
    if (freed < 1e-9) break;
    for (const [code, w] of out) {
      const singleOk = !maxW || w < maxW - 1e-12;
      if (!singleOk) continue;
      if (maxI) {
        let sum = 0;
        for (const [c, x] of out) if (industryOf(c) === industryOf(code)) sum += x;
        if (sum >= maxI - 1e-12) continue;
      }
      recipients.push([code, w]);
    }
    const recipientTotal = recipients.reduce((a, [, w]) => a + w, 0);
    if (!recipientTotal) break;
    for (const [code, w] of recipients) {
      const industry = industryOf(code);
      const industryRoom = maxI
        ? Math.max(0, maxI - [...out.entries()].filter(([c]) => industryOf(c) === industry).reduce((a, [, x]) => a + x, 0))
        : Infinity;
      const singleRoom = maxW ? Math.max(0, maxW - w) : Infinity;
      const add = Math.min(freed * (w / recipientTotal), singleRoom, industryRoom);
      if (add > 0) out.set(code, w + add);
    }
    const sum = [...out.values()].reduce((a, b) => a + b, 0);
    if (sum > 1) for (const [code, w] of out) out.set(code, w / sum);
  }
  const sum = [...out.values()].reduce((a, b) => a + b, 0);
  const cashWeight = Math.max(0, 1 - sum);
  if (cashWeight > 0.005) warnings.push(`权重上限约束后约 ${round(cashWeight * 100, 1)}% 无法配置，保留为现金`);
  if (maxI) {
    const sums = new Map();
    for (const [code, w] of out) sums.set(industryOf(code), (sums.get(industryOf(code)) || 0) + w);
    for (const [industry, w] of sums) if (w > maxI + 0.005) warnings.push(`行业 ${industry} 权重 ${round(w * 100, 1)}% 仍高于上限（无可用承接标的）`);
  }
  return { weights: out, warnings, cashWeight };
}

/**
 * 简易风险平价：按日波动率倒数分配权重。不是完整风险贡献优化，未含相关性。
 */
export function riskParityTargets(volatilityByCode = {}) {
  const rows = Object.entries(volatilityByCode)
    .map(([code, vol]) => ({ code, vol: Number(vol) }))
    .filter((x) => x.code && Number.isFinite(x.vol) && x.vol > 0);
  if (rows.length < 2) return null;
  const inv = rows.map((x) => ({ ...x, inv: 1 / x.vol }));
  const total = inv.reduce((a, x) => a + x.inv, 0);
  return inv.map((x) => ({ code: x.code, weight: round((x.inv / total) * 100, 4) })).sort((a, b) => b.weight - a.weight);
}

/**
 * 行业中性：各行业等权，组内按给定目标权重归一化；无给定权重时组内等权。
 */
export function sectorNeutralTargets({ codes = [], industries = {}, baseWeights = {} } = {}) {
  const list = [...new Set(codes.filter(Boolean))];
  if (!list.length) return { targets: [], warnings: ['缺少标的，无法生成行业中性权重'] };
  const groups = new Map();
  for (const code of list) {
    const industry = industries[code] || '其他';
    if (!groups.has(industry)) groups.set(industry, []);
    groups.get(industry).push(code);
  }
  const warnings = [];
  if (groups.size === 1) warnings.push('所有标的属于同一行业，行业中性退化为组合内等权/目标权重');
  const share = 100 / groups.size;
  const targets = [];
  for (const [industry, members] of groups) {
    const raw = members.map((code) => Math.max(0, Number(baseWeights[code]) || 0));
    const total = raw.reduce((a, b) => a + b, 0);
    const weights = total > 0 ? raw.map((w) => (w / total) * share) : members.map(() => share / members.length);
    members.forEach((code, i) => targets.push({ code, industry, weight: round(weights[i], 4) }));
  }
  return { targets, warnings, industries: groups.size };
}

/**
 * 再平衡清单：只生成建议，不执行交易。目标权重为百分数（0-100）。
 * constraints: { maxWeightPct, maxIndustryWeightPct }；fees: { buyBps, sellBps, sellTaxBps, minFeeCny }。
 */
export function rebalancePlan({
  equityCny,
  cashCny = 0,
  positions = [],
  targets = [],
  cashReservePct = 0,
  fxRates = {},
  quotes = new Map(),
  mode = 'explicit',
  constraints = {},
  industries = {},
  fees = null,
}) {
  if (!(equityCny > 0)) return { available: false, reason: '组合权益必须为正，无法生成再平衡清单', actions: [], warnings: [] };
  let list = Array.isArray(targets) ? targets.filter((t) => t && t.code) : [];
  if (mode === 'equal') {
    const codes = [...new Set(positions.map((p) => p.code))];
    if (!codes.length) return { available: false, reason: '暂无持仓，无法按等权生成清单', actions: [], warnings: [] };
    list = codes.map((code) => ({ code, weight: 100 / codes.length }));
  }
  if (!list.length) return { available: false, reason: '缺少目标权重', actions: [], warnings: [] };
  const total = list.reduce((a, t) => a + Math.max(0, Number(t.weight) || 0), 0);
  if (!(total > 0)) return { available: false, reason: '目标权重之和必须为正', actions: [], warnings: [] };
  const reserve = Math.min(95, Math.max(0, Number(cashReservePct) || 0));
  const scale = (1 - reserve / 100) / total;
  const weightMap = new Map(list.map((t) => [String(t.code), Math.max(0, Number(t.weight) || 0) * scale]));
  const industryMap = { ...industries };
  for (const t of list) if (t.industry && !industryMap[t.code]) industryMap[t.code] = t.industry;
  const capped = applyWeightCaps({
    weights: weightMap,
    industries: industryMap,
    maxWeightPct: constraints.maxWeightPct,
    maxIndustryWeightPct: constraints.maxIndustryWeightPct,
  });
  const weights = capped.weights;
  const codes = new Set([...positions.map((p) => p.code), ...weights.keys()]);
  const actions = [];
  const warnings = [...capped.warnings];
  let buysCny = 0;
  let sellsCny = 0;
  let buyFeesCny = 0;
  let sellFeesCny = 0;
  for (const code of codes) {
    const pos = positions.find((p) => p.code === code);
    const q = quotes.get(code) || null;
    const price = q?.price ?? pos?.price ?? null;
    const currency = q?.currency || pos?.currency || currencyOfSymbol(code);
    const fx = currency === 'CNY' ? 1 : Number(fxRates[currency]);
    const weight = weights.get(code) || 0;
    const currentValue = pos?.marketValueCny ?? 0;
    const targetValue = equityCny * weight;
    const delta = targetValue - currentValue;
    if (!(price > 0) || !(fx > 0)) {
      actions.push({ code, name: q?.name || pos?.name || code, available: false, reason: '缺少价格或汇率', currentValue: round(currentValue, 2), targetValue: round(targetValue, 2) });
      continue;
    }
    const lot = isAShareSymbol(code) ? 100 : 1;
    let qty = delta / (price * fx);
    qty = Math.round(qty / lot) * lot;
    if (qty === 0) {
      actions.push({ code, name: q?.name || pos?.name || code, available: true, action: 'hold', qty: 0, price, currency, currentValue: round(currentValue, 2), targetValue: round(targetValue, 2), estimatedAmountCny: 0, estimatedFeeCny: 0 });
      continue;
    }
    const action = qty > 0 ? 'buy' : 'sell';
    const amountCny = Math.abs(qty * price * fx);
    const fee = feeForAction(marketOfCode(code), action, amountCny, fees);
    if (action === 'buy') {
      buysCny += amountCny;
      buyFeesCny += fee;
    } else {
      sellsCny += amountCny;
      sellFeesCny += fee;
    }
    actions.push({
      code,
      name: q?.name || pos?.name || code,
      available: true,
      action,
      qty: Math.abs(qty),
      lot,
      price: round(price, 4),
      currency,
      currentValue: round(currentValue, 2),
      targetValue: round(targetValue, 2),
      estimatedAmountCny: round(amountCny, 2),
      estimatedFeeCny: fee,
      note: isAShareSymbol(code) ? `按 ${lot} 股整数倍` : '港美股按 1 股估算，实际需按每手股数调整',
    });
  }
  const estimatedFeesCny = round(buyFeesCny + sellFeesCny, 2);
  const cashAfterCny = round(cashCny - buysCny + sellsCny - estimatedFeesCny, 2);
  if (buysCny + buyFeesCny > cashCny + sellsCny - sellFeesCny + 1e-6) {
    warnings.push(`买入约需 ${round(buysCny + buyFeesCny, 2)} CNY（含费用），可用现金与卖出净回款约 ${round(cashCny + sellsCny - sellFeesCny, 2)} CNY，需补充资金或降低目标仓位`);
  }
  actions.sort((a, b) => (a.action === 'sell' ? -1 : 1) - (b.action === 'sell' ? -1 : 1) || b.estimatedAmountCny - a.estimatedAmountCny);
  return {
    available: true,
    equityCny: round(equityCny, 2),
    cashCny: round(cashCny, 2),
    cashReservePct: reserve,
    normalizedWeights: [...weights.entries()].map(([code, w]) => ({ code, weight: round(w * 100, 2), industry: industryMap[code] || null })),
    actions,
    cashAfterCny,
    estimatedFeesCny,
    feesEstimated: Boolean(fees),
    constraints: {
      maxWeightPct: Number(constraints.maxWeightPct) || null,
      maxIndustryWeightPct: Number(constraints.maxIndustryWeightPct) || null,
      cashFromConstraintsPct: round(capped.cashWeight * 100, 2),
    },
    warnings,
  };
}
