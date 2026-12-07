import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, bm25Rank, bm25RankEnhanced, buildEvidenceGraph, eventTypeOf } from '../src/intel/evidence.js';
import { expandQuery } from '../src/intel/synonyms.js';

function row(id, title, body = '', importance = 0.5, publishedAt = '2026-11-16 10:00:00') {
  return { id, title, body, importance, sentiment: 0, publishedAt, source: '测试', url: '', symbols: [], sectors: [], tags: [] };
}

test('中文分词生成二元词与英文词元', () => {
  const tokens = tokenize('央行宣布降息0.5个百分点，AAPL 上涨');
  assert.ok(tokens.includes('降息'));
  assert.ok(tokens.includes('央行'));
  assert.ok(tokens.includes('aapl'));
});

test('BM25 将相关文档排在前面', () => {
  const rows = [
    row('1', '央行宣布降息，市场情绪回暖'),
    row('2', '公司发布新品，股价小幅波动'),
    row('3', '半导体板块资金净流入'),
  ];
  const ranked = bm25Rank(rows, '降息', 10);
  assert.equal(ranked[0].id, '1');
  assert.ok(ranked[0].relevance > 0);
});

test('查询为空时按重要度排序', () => {
  const rows = [row('1', '低', '', 0.2), row('2', '高', '', 0.9)];
  const ranked = bm25Rank(rows, '', 10);
  assert.equal(ranked[0].id, '2');
});

test('不相关查询返回空', () => {
  const rows = [row('1', '公司发布新品')];
  assert.equal(bm25Rank(rows, '降息', 10).length, 0);
});

test('同义词扩展让「芯片」命中「半导体」文档', () => {
  const rows = [row('1', '半导体板块资金净流入'), row('2', '白酒消费回暖')];
  assert.equal(bm25Rank(rows, '芯片', 10).length, 0);
  const ranked = bm25RankEnhanced(rows, '芯片', 10, { now: Date.parse('2026-11-16T12:00:00+08:00') });
  assert.equal(ranked[0].id, '1');
  assert.ok(ranked[0].ranking.expandedTerms.length > 0);
});

test('时间衰减让同等相关内容中更新的文档排前', () => {
  const rows = [
    row('old', '半导体需求回暖', '', 0.5, '2026-06-01 10:00:00'),
    row('new', '半导体需求回暖', '', 0.5, '2026-11-15 10:00:00'),
  ];
  const ranked = bm25RankEnhanced(rows, '半导体', 10, { now: Date.parse('2026-11-16T12:00:00+08:00') });
  assert.equal(ranked[0].id, 'new');
});

test('AI 查询不会错误扩展到百度等同含 ai 的词', () => {
  const exp = expandQuery('AI');
  assert.ok(exp.terms.includes('人工智能'));
  assert.ok(!exp.terms.includes('Baidu'));
  assert.ok(!exp.groups.includes('百度'));
});

test('证据图谱输出情报→标的/板块/事件链', () => {
  const rows = [
    {
      ...row('1', '英伟达发布新芯片，算力板块上涨', '', 0.9, '2026-11-16 10:00:00'),
      symbols: [{ code: '105.NVDA', name: '英伟达' }],
      sectors: ['半导体', '人工智能'],
      sentiment: 0.3,
      url: 'https://example.com/1',
    },
    {
      ...row('2', '英伟达财报超预期', '', 0.8, '2026-11-15 10:00:00'),
      symbols: [{ code: '105.NVDA', name: '英伟达' }],
      sectors: ['人工智能'],
      sentiment: 0.5,
      url: 'https://example.com/2',
    },
  ];
  assert.equal(eventTypeOf(rows[1]), '业绩');
  const graph = buildEvidenceGraph(rows, '105.NVDA');
  assert.ok(graph.nodes.some((n) => n.type === 'symbol' && n.code === '105.NVDA'));
  assert.ok(graph.nodes.some((n) => n.type === 'sector' && n.label === '半导体'));
  assert.ok(graph.nodes.some((n) => n.type === 'event' && n.label === '业绩'));
  assert.ok(graph.edges.some((e) => e.type === 'belongs'));
  assert.ok(graph.eventChains.length >= 2);
});
