import test from 'node:test';
import assert from 'node:assert/strict';
import { sentimentOf, matchSectors, matchTags, dedupeKey, tagIntel } from '../src/intel/tagger.js';

test('情绪识别：利好为正、利空为负', () => {
  assert.ok(sentimentOf('公司业绩超预期，获大额订单，股价涨停').score > 0.2);
  assert.ok(sentimentOf('公司被立案调查，业绩亏损，股价暴跌').score < -0.2);
  assert.equal(sentimentOf('公司召开股东大会').score, 0);
});

test('板块识别覆盖常见主题', () => {
  assert.ok(matchSectors('半导体芯片需求回暖，晶圆厂扩产').includes('半导体'));
  assert.ok(matchSectors('光伏组件出口订单增长').includes('光伏'));
  assert.ok(matchSectors('央行降准，房地产政策优化').includes('宏观政策'));
});

test('标签识别包含政策与风险', () => {
  const { tags } = matchTags('证监会发布监管新规，某公司因违规被立案处罚');
  assert.ok(tags.includes('政策'));
  assert.ok(tags.includes('风险'));
});

test('去重键忽略空白和标点', () => {
  assert.equal(dedupeKey('贵州茅台：发布 2026 年三季报！'), dedupeKey('贵州茅台 发布2026年三季报'));
});

test('来源唯一标识优先作为去重键', () => {
  const item = tagIntel({
    id: 'sec:1',
    kind: 'announcement',
    source: 'SEC EDGAR',
    title: '苹果（AAPL）重大事项 8-K',
    body: '',
    symbols: [{ code: '105.AAPL', name: '苹果' }],
    dedupe_key: 'sec:1',
    published_at: '2026-11-16 10:00:00',
  });
  assert.equal(item.dedupe_key, 'sec:1');
});

test('自选/持仓标的获得重要度加权', () => {
  const base = {
    id: 'x:1',
    kind: 'news',
    source: '测试',
    title: '某公司发布业绩预增公告',
    body: '',
    symbols: [{ code: '600519', name: '贵州茅台' }],
    published_at: '2026-11-16 10:00:00',
  };
  const plain = tagIntel(base, {});
  const boosted = tagIntel(base, { holdingCodes: new Set(['600519']) });
  assert.ok(boosted.importance > plain.importance);
  assert.ok(boosted.importance <= 0.99);
});
