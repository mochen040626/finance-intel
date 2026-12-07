import test from 'node:test';
import assert from 'node:assert/strict';
import { technicalSignal } from '../src/analysis/signal.js';
import { backtestSignal } from '../src/analysis/backtest.js';
import { computePositions, positionForCode } from '../src/analysis/portfolio.js';
import { buildAdvice } from '../src/analysis/advisor.js';
import { makeKlines } from './helpers.js';

test('上升趋势的技术评分偏高，价位关系合理', () => {
  const k = makeKlines(160, { driftPct: 0.5, volume: 20000 });
  const quote = { price: k.at(-1).close, changePct: 1 };
  const sig = technicalSignal(k, quote);
  assert.ok(sig.available);
  assert.ok(sig.score >= 55, `score=${sig.score}`);
  assert.ok(sig.levels.support < quote.price);
  assert.ok(sig.levels.resistance > quote.price);
  assert.ok(sig.levels.stopRef < quote.price);
  assert.ok(sig.signals.length > 0);
});

test('下降趋势的技术评分偏低，且包含负面信号', () => {
  const k = makeKlines(160, { driftPct: -0.5 });
  const sig = technicalSignal(k, { price: k.at(-1).close, changePct: -1 });
  assert.ok(sig.score <= 45, `score=${sig.score}`);
  assert.ok(sig.negativeSignals.length > 0);
  assert.ok(sig.levels.support < k.at(-1).close);
});

test('数据不足时返回不可用', () => {
  const sig = technicalSignal(makeKlines(10));
  assert.equal(sig.available, false);
  assert.equal(sig.score, 50);
});

test('回测在波动行情中产生交易并给出基准', () => {
  const k = makeKlines(420, { driftPct: 0.02, wavePct: 7, waveLen: 18 });
  const bt = backtestSignal(k);
  assert.equal(bt.available, true);
  assert.ok(bt.trades >= 1, `trades=${bt.trades}`);
  assert.ok(Number.isFinite(bt.totalReturn));
  assert.ok(Number.isFinite(bt.benchmarkReturn));
  assert.ok(bt.equity.length > 10);
  assert.ok(bt.maxDrawdown <= 0);
});

test('平均成本与已实现盈亏计算', () => {
  const trades = [
    { id: 1, code: '600519', name: '贵州茅台', side: 'buy', price: 10, qty: 100, fee: 5, tradeDate: '2026-01-01' },
    { id: 2, code: '600519', name: '贵州茅台', side: 'buy', price: 20, qty: 100, fee: 5, tradeDate: '2026-01-02' },
    { id: 3, code: '600519', name: '贵州茅台', side: 'sell', price: 30, qty: 50, fee: 5, tradeDate: '2026-01-03' },
  ];
  const [p] = computePositions(trades);
  assert.equal(p.qty, 150);
  assert.ok(Math.abs(p.avgCost - 15.05) < 1e-9);
  assert.ok(Math.abs(p.realized - ((30 - 15.05) * 50 - 5)) < 1e-9);
  assert.ok(Math.abs(p.costBasis - 15.05 * 150) < 1e-9);
  assert.equal(positionForCode('600519', [p]).qty, 150);
});

test('清仓后持仓归零且保留已实现盈亏', () => {
  const trades = [
    { id: 1, code: '000001', name: '平安银行', side: 'buy', price: 10, qty: 100, fee: 0, tradeDate: '2026-01-01' },
    { id: 2, code: '000001', name: '平安银行', side: 'sell', price: 12, qty: 100, fee: 0, tradeDate: '2026-01-02' },
  ];
  const [p] = computePositions(trades);
  assert.equal(p.qty, 0);
  assert.equal(p.realized, 200);
  assert.equal(positionForCode('000001', [p]), null);
});

test('综合研判包含分数、结论、风险与失效条件', () => {
  const k = makeKlines(180, { driftPct: 0.3, wavePct: 3 });
  const quote = { price: k.at(-1).close, changePct: 1, pe: 20 };
  const advice = buildAdvice({
    code: '600519',
    name: '贵州茅台',
    quote,
    kline: k,
    summary: { count: 3, sentiment: 0.3, positive: 2, negative: 0, top: [{ title: '测试利好', source: '测试', publishedAt: '2026-01-01' }] },
    market: { regime: { label: '均衡', score: 55, reasons: ['测试'] } },
    position: null,
  });
  assert.ok(advice.composite >= 0 && advice.composite <= 100);
  assert.ok(advice.verdict.label);
  assert.ok(advice.verdict.action);
  assert.ok(advice.reasons.length >= 3);
  assert.ok(advice.invalidation.includes('跌破'));
  assert.ok(advice.disclaimer.includes('不构成投资建议'));
});
