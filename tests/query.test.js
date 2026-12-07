import test from 'node:test';
import assert from 'node:assert/strict';
import { detectIntent } from '../src/query/ask.js';

const cases = [
  ['今天市场怎么样', 'market', { sectorCount: 0 }],
  ['上证指数现在如何', 'market', { sectorCount: 0 }],
  ['茅台现在多少钱', 'quote', {}],
  ['600519 走势', 'advice', { hasSymbol: true }],
  ['分析一下宁德时代', 'advice', { hasSymbol: true }],
  ['茅台该不该买', 'advice', { hasSymbol: true }],
  ['我的持仓怎么样', 'portfolio', {}],
  ['今天有什么重要消息', 'intel', {}],
  ['宁德时代最近有什么公告', 'intel', { hasSymbol: true }],
  ['半导体板块资金流', 'sector', { sectorCount: 1 }],
  ['新能源车最近怎么样', 'sector', { sectorCount: 1 }],
  ['半导体有什么消息', 'intel', { sectorCount: 1 }],
  ['腾讯控股多少钱', 'quote', {}],
  ['分析一下苹果', 'advice', {}],
  ['AAPL 回测', 'backtest', {}],
  ['我的组合风险怎么样', 'portfolio', {}],
  ['茅台证据链', 'intel', { hasSymbol: true }],
  ['把宁德时代加入自选', 'watch', { hasSymbol: true }],
  ['取消自选 002594', 'watch', {}],
  ['提醒我茅台跌破1400元', 'alert', { hasSymbol: true }],
  ['记录买入 600519 100股 1400元', 'trade', { hasSymbol: true }],
  ['清仓茅台', 'trade', { hasSymbol: true }],
  ['回测 600519', 'backtest', { hasSymbol: true }],
  ['生成今日简报', 'brief', {}],
  ['刷新情报', 'refresh', {}],
  ['你好', 'help', {}],
  ['随便说说', 'search', {}],
];

test('中文意图路由矩阵', () => {
  for (const [q, expected, opts] of cases) {
    const got = detectIntent(q, { hasSymbol: false, sectorCount: 0, ...opts });
    assert.equal(got, expected, `「${q}」期望 ${expected}，实际 ${got}`);
  }
});

test('空输入返回帮助', () => {
  assert.equal(detectIntent(''), 'help');
  assert.equal(detectIntent('   '), 'help');
});

test('疑问式买入不误记为交易', () => {
  assert.equal(detectIntent('茅台能不能买入', { hasSymbol: true }), 'advice');
  assert.equal(detectIntent('记录买入茅台100股1400元', { hasSymbol: true }), 'trade');
});
