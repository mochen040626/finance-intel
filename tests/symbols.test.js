import test from 'node:test';
import assert from 'node:assert/strict';
import { currencyOfSymbol, displayCode, isSymbolInput, resolveSymbol } from '../src/symbols.js';

test('标的输入格式识别', () => {
  for (const s of ['600519', '00700', '116.00700', '105.AAPL', 'AAPL', 'BRK.B']) {
    assert.equal(isSymbolInput(s), true, s);
  }
  for (const s of ['', '123', '12345.6', '@@@', '1234567']) {
    assert.equal(isSymbolInput(s), false, s);
  }
});

test('显示代码与币种', () => {
  assert.equal(displayCode('116.00700'), '00700');
  assert.equal(displayCode('105.AAPL'), 'AAPL');
  assert.equal(displayCode('600519'), '600519');
  assert.equal(currencyOfSymbol('116.00700'), 'HKD');
  assert.equal(currencyOfSymbol('105.AAPL'), 'USD');
  assert.equal(currencyOfSymbol('600519'), 'CNY');
});

test('本地解析 A 股、港股与显式 secid', async () => {
  const a = await resolveSymbol('600519');
  assert.equal(a.canonical, '600519');
  assert.equal(a.secid, '1.600519');
  const hk = await resolveSymbol('00700');
  assert.equal(hk.canonical, '116.00700');
  assert.equal(hk.secid, '116.00700');
  const idx = await resolveSymbol('1.000300');
  assert.equal(idx.canonical, '1.000300');
  assert.equal(idx.market, 1);
});
