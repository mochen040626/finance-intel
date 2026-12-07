import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyWeightCaps,
  cashBalances,
  convertAt,
  rateOn,
  rebalancePlan,
  riskParityTargets,
  sectorNeutralTargets,
  twrFromDaily,
  xirr,
} from '../src/analysis/ledger.js';
import { marketOfSymbol } from '../src/analysis/benchmark.js';

test('XIRR：一年期 10% 收益约等于 0.10', () => {
  const rate = xirr([
    { date: '2025-11-16', amount: -100000 },
    { date: '2026-11-16', amount: 110000 },
  ]);
  assert.ok(rate > 0.09 && rate < 0.11, `XIRR=${rate}`);
  assert.equal(xirr([{ date: '2026-11-16', amount: 100 }]), null);
});

test('TWR：剔除外部现金流后连乘日收益', () => {
  const noFlow = twrFromDaily({ values: [100, 110, 99], flows: [0, 0, 0] });
  assert.equal(noFlow.available, true);
  assert.ok(Math.abs(noFlow.twr - -0.01) < 1e-9);
  const withFlow = twrFromDaily({ values: [100, 210, 220], flows: [0, 100, 0] });
  assert.equal(withFlow.available, true);
  assert.ok(Math.abs(withFlow.twr - (1.1 * (220 / 210) - 1)) < 1e-9);
  assert.equal(twrFromDaily({ values: [0, 100], flows: [0, 0] }).available, false);
});

test('现金账户：入金、买入、卖出与手续费', () => {
  const cash = cashBalances(
    [
      { code: '600519', side: 'buy', price: 10, qty: 100, fee: 5, trade_date: '2026-11-01' },
      { code: '600519', side: 'sell', price: 12, qty: 50, fee: 2, trade_date: '2026-11-02' },
    ],
    [{ currency: 'CNY', amount: 2000 }],
  );
  assert.equal(cash.length, 1);
  assert.equal(cash[0].currency, 'CNY');
  assert.equal(cash[0].balance, 1593);
  assert.equal(cash[0].deposits, 2000);
  assert.equal(cash[0].fees, 7);
});

test('历史汇率按日期取最近一条，缺失时回退当前汇率', () => {
  const rows = [{ date: '2026-11-01', rate: 7 }, { date: '2026-11-10', rate: 7.1 }];
  assert.equal(rateOn(rows, '2026-11-05'), 7);
  const exact = convertAt(100, 'USD', '2026-11-05', { history: rows, currentRates: { USD: 7.2 } });
  assert.equal(exact.value, 700);
  assert.equal(exact.exact, true);
  const fallback = convertAt(100, 'USD', '2026-10-01', { history: rows, currentRates: { USD: 7.2 } });
  assert.equal(fallback.value, 720);
  assert.equal(fallback.exact, false);
  assert.equal(convertAt(100, 'USD', '2026-10-01', { history: rows, currentRates: {} }).value, null);
});

test('再平衡清单：卖出旧仓、买入新仓，A 股按 100 股取整', () => {
  const plan = rebalancePlan({
    equityCny: 150000,
    cashCny: 10000,
    positions: [{ code: '600519', name: '贵州茅台', price: 1400, currency: 'CNY', marketValueCny: 140000, qty: 100 }],
    targets: [{ code: '510300', weight: 100 }],
    fxRates: { CNY: 1 },
    quotes: new Map([['510300', { code: '510300', name: '沪深300ETF', price: 4, currency: 'CNY' }]]),
  });
  assert.equal(plan.available, true);
  const sell = plan.actions.find((a) => a.code === '600519');
  const buy = plan.actions.find((a) => a.code === '510300');
  assert.equal(sell.action, 'sell');
  assert.equal(sell.qty, 100);
  assert.equal(buy.action, 'buy');
  assert.equal(buy.qty % 100, 0);
  assert.ok(buy.qty > 0);
  assert.equal(plan.cashAfterCny, 0);
  assert.equal(plan.warnings.length, 0);
});

test('市场识别覆盖 A/H/US', () => {
  assert.equal(marketOfSymbol('600519'), 'A');
  assert.equal(marketOfSymbol('116.00700'), 'HK');
  assert.equal(marketOfSymbol('105.AAPL'), 'US');
  assert.equal(marketOfSymbol('106.MCD'), 'US');
  assert.equal(marketOfSymbol('1.000300'), null);
});

test('权重上限：单票上限生效，超出部分留作现金', () => {
  const plan = rebalancePlan({
    equityCny: 100000,
    cashCny: 0,
    positions: [],
    targets: [
      { code: '600519', weight: 30 },
      { code: '300750', weight: 30 },
      { code: '002594', weight: 30 },
    ],
    constraints: { maxWeightPct: 25 },
    fxRates: { CNY: 1 },
    quotes: new Map([
      ['600519', { code: '600519', name: '茅台', price: 100, currency: 'CNY' }],
      ['300750', { code: '300750', name: '宁德', price: 100, currency: 'CNY' }],
      ['002594', { code: '002594', name: '比亚迪', price: 100, currency: 'CNY' }],
    ]),
  });
  assert.equal(plan.available, true);
  for (const w of plan.normalizedWeights) assert.ok(w.weight <= 25.0001, `权重 ${w.weight}`);
  assert.ok(plan.constraints.cashFromConstraintsPct >= 24.9);
  assert.ok(plan.warnings.some((w) => w.includes('保留为现金')));
});

test('行业上限：行业超限按比例压缩', () => {
  const { weights, warnings } = applyWeightCaps({
    weights: new Map([
      ['a', 0.4],
      ['b', 0.4],
      ['c', 0.2],
    ]),
    industries: { a: '半导体', b: '半导体', c: '银行' },
    maxIndustryWeightPct: 50,
  });
  const semi = (weights.get('a') || 0) + (weights.get('b') || 0);
  assert.ok(Math.abs(semi - 0.5) < 1e-9, `半导体合计 ${semi}`);
  assert.ok(warnings.some((w) => w.includes('半导体')) || Math.abs(weights.get('c') - 0.5) < 1e-9);
});

test('再平衡费用：买入金额按 bps 与最低费用估算，现金扣费', () => {
  const plan = rebalancePlan({
    equityCny: 100000,
    cashCny: 100000,
    positions: [],
    targets: [{ code: '600519', weight: 100 }],
    fxRates: { CNY: 1 },
    quotes: new Map([['600519', { code: '600519', name: '茅台', price: 100, currency: 'CNY' }]]),
    fees: { buyBps: 10, sellBps: 10, sellTaxBps: 5, minFeeCny: 5 },
  });
  const buy = plan.actions.find((a) => a.code === '600519');
  assert.equal(buy.qty, 1000);
  assert.equal(buy.estimatedFeeCny, 100);
  assert.equal(plan.estimatedFeesCny, 100);
  assert.equal(plan.feesEstimated, true);
  assert.equal(plan.cashAfterCny, -100);
  assert.ok(plan.warnings.some((w) => w.includes('含费用')));
});

test('风险平价：逆波动率权重归一化', () => {
  const targets = riskParityTargets({ a: 0.2, b: 0.4, bad: 0, missing: null });
  assert.ok(targets);
  assert.equal(targets.length, 2);
  const a = targets.find((x) => x.code === 'a');
  const b = targets.find((x) => x.code === 'b');
  assert.ok(Math.abs(a.weight - 66.6667) < 0.01);
  assert.ok(Math.abs(b.weight - 33.3333) < 0.01);
  assert.equal(riskParityTargets({ a: 0.2 }), null);
});

test('行业中性：行业等权，组内按目标权重拆分', () => {
  const { targets } = sectorNeutralTargets({
    codes: ['a', 'b', 'c'],
    industries: { a: '半导体', b: '半导体', c: '银行' },
    baseWeights: { a: 60, b: 40 },
  });
  const by = Object.fromEntries(targets.map((t) => [t.code, t.weight]));
  assert.ok(Math.abs(by.a - 30) < 1e-6);
  assert.ok(Math.abs(by.b - 20) < 1e-6);
  assert.ok(Math.abs(by.c - 50) < 1e-6);
  const total = targets.reduce((s, t) => s + t.weight, 0);
  assert.ok(Math.abs(total - 100) < 1e-6);
});
