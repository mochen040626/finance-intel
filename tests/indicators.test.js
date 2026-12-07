import test from 'node:test';
import assert from 'node:assert/strict';
import { sma, ema, macd, rsi, kdj, boll, atr, computeIndicators, maxDrawdown } from '../src/analysis/indicators.js';
import { makeKlines } from './helpers.js';

test('SMA 计算正确且前置为空', () => {
  assert.deepEqual(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
});

test('EMA 长度一致且趋势向上', () => {
  const e = ema([1, 2, 3, 4, 5], 3);
  assert.equal(e.length, 5);
  assert.ok(e[4] > e[0]);
});

test('MACD 三条线长度一致', () => {
  const closes = makeKlines(80).map((k) => k.close);
  const m = macd(closes);
  assert.equal(m.dif.length, closes.length);
  assert.equal(m.dea.length, closes.length);
  assert.equal(m.hist.length, closes.length);
});

test('RSI 单边上涨为 100', () => {
  const closes = Array.from({ length: 40 }, (_, i) => 100 + i);
  const r = rsi(closes, 14);
  assert.equal(r[39], 100);
});

test('KDJ 在合理区间且 J 可越界', () => {
  const k = makeKlines(60);
  const v = kdj(k, 9, 3, 3);
  const lastK = v.k.at(-1);
  const lastD = v.d.at(-1);
  assert.ok(lastK >= 0 && lastK <= 100);
  assert.ok(lastD >= 0 && lastD <= 100);
});

test('BOLL 上轨高于下轨', () => {
  const closes = makeKlines(80).map((k) => k.close);
  const b = boll(closes, 20, 2);
  assert.ok(b.upper.at(-1) > b.lower.at(-1));
});

test('ATR 为正且长度一致', () => {
  const k = makeKlines(100);
  const a = atr(k, 14);
  assert.equal(a.length, 100);
  assert.ok(a.at(-1) > 0);
});

test('computeIndicators 输出关键字段', () => {
  const k = makeKlines(160);
  const ind = computeIndicators(k);
  assert.ok(ind);
  const L = ind.latest;
  for (const key of ['ma5', 'ma10', 'ma20', 'ma60', 'rsi14', 'atr14', 'high20', 'low20', 'volatility20']) {
    assert.ok(Number.isFinite(L[key]), `${key} 不是数字`);
  }
  assert.ok(L.high20 >= L.close * 0.98);
  assert.ok(L.low20 <= L.close * 1.02);
});

test('最大回撤为负值', () => {
  assert.ok(maxDrawdown([100, 120, 90, 110]) <= -25);
});
