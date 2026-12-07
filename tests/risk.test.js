import test from 'node:test';
import assert from 'node:assert/strict';
import { pearson, riskMetricsFromReturns, stdev } from '../src/analysis/risk.js';
import { convertToCny } from '../src/analysis/fx.js';

function wave(n, amp = 0.02, phase = 0) {
  return Array.from({ length: n }, (_, i) => amp * Math.sin((i + phase) / 5) + 0.0005);
}

test('相关系数：同向为 1，反向为 -1', () => {
  assert.ok(Math.abs(pearson([1, 2, 3, 4], [2, 4, 6, 8]) - 1) < 1e-9);
  assert.ok(Math.abs(pearson([1, 2, 3, 4], [8, 6, 4, 2]) + 1) < 1e-9);
  assert.equal(pearson([1, 1, 1], [1, 2, 3]), null);
});

test('组合风险指标字段完整且在合理范围', () => {
  const returnsByCode = { A: wave(80, 0.02), B: wave(80, 0.015, 8) };
  const weights = { A: 0.6, B: 0.4 };
  const metrics = riskMetricsFromReturns({ returnsByCode, weights, benchmarkReturns: wave(80, 0.012), industryWeights: { 行业1: 0.6, 行业2: 0.4 } });
  assert.ok(metrics);
  assert.equal(metrics.days, 80);
  assert.ok(metrics.volatility > 0);
  assert.ok(metrics.maxDrawdown <= 0);
  assert.ok(metrics.diversificationScore >= 0 && metrics.diversificationScore <= 100);
  assert.ok(metrics.correlations.length === 1);
  assert.ok(Number.isFinite(metrics.beta));
  assert.ok(metrics.equity.length > 10);
});

test('收益序列不足返回 null', () => {
  assert.equal(riskMetricsFromReturns({ returnsByCode: { A: [0.01] }, weights: { A: 1 } }), null);
});

test('stdev 对常量序列为 0', () => {
  assert.equal(stdev([0.01, 0.01, 0.01]), 0);
});

test('汇率折算：人民币不变，外币按汇率', () => {
  const rates = { CNY: 1, USD: 7, HKD: 0.9 };
  assert.equal(convertToCny(100, 'CNY', rates), 100);
  assert.equal(convertToCny(100, 'USD', rates), 700);
  assert.equal(convertToCny(100, 'HKD', rates), 90);
  assert.equal(convertToCny(100, 'JPY', rates), null);
});
