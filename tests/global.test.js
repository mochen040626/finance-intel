import test from 'node:test';
import assert from 'node:assert/strict';
import { globalEntityList, matchGlobalEntities } from '../src/intel/global.js';
import { resolveSymbol, tagIntel } from '../src/intel/tagger.js';

const codes = (text) => matchGlobalEntities(text).map((x) => x.code);

test('港美股常见公司映射到统一 secid', () => {
  const c = codes('腾讯控股发布财报，苹果AI眼镜亮相，英伟达涨超3%，特斯拉交付量创新高');
  assert.ok(c.includes('116.00700'));
  assert.ok(c.includes('105.AAPL'));
  assert.ok(c.includes('105.NVDA'));
  assert.ok(c.includes('105.TSLA'));
});

test('双重上市同时写入两地代码', () => {
  const c = codes('阿里巴巴发布财报');
  assert.ok(c.includes('106.BABA'));
  assert.ok(c.includes('116.09988'));
});

test('英文 ticker 可识别', () => {
  const c = codes('AAPL 与 NVDA 上涨，MSFT 财报超预期');
  assert.ok(c.includes('105.AAPL'));
  assert.ok(c.includes('105.NVDA'));
  assert.ok(c.includes('105.MSFT'));
});

test('水果、谷物、人名、学术词不误标', () => {
  assert.ok(!codes('苹果期货主力合约上涨，红富士产地价格走低').includes('105.AAPL'));
  assert.ok(!codes('小米粥和小米椒价格').includes('116.01810'));
  assert.ok(!codes('联合国官员阿里沙赫巴纳表示').includes('106.BABA'));
  assert.ok(!codes('高通量测序技术取得进展').includes('105.QCOM'));
  assert.ok(!codes('殷墟甲骨文发现新卜辞').includes('106.ORCL'));
  assert.ok(!codes('亚马逊雨林保护').includes('105.AMZN'));
  assert.ok(!codes('美国银行业危机').includes('106.BAC'));
  assert.ok(!codes('微软雅黑字体').includes('105.MSFT'));
});

test('A 股同名片段不误标海外公司', () => {
  assert.ok(!codes('博通股份涨停').includes('105.AVGO'));
  assert.ok(!codes('海思科发布公告').includes('105.CSCO'));
  assert.ok(!codes('九强生物发布公告').includes('106.JNJ'));
  assert.ok(!codes('京东方A涨停').includes('105.JD'));
});

test('公司语境可识别', () => {
  assert.ok(codes('小米集团发布SU7').includes('116.01810'));
  assert.ok(codes('阿里巴巴港股上涨').includes('116.09988'));
  assert.ok(codes('甲骨文公司发布财报').includes('106.ORCL'));
  assert.ok(codes('快手科技发布财报').includes('116.01024'));
  assert.ok(codes('美国银行发布财报').includes('106.BAC'));
  assert.ok(codes('京东物流发布财报').includes('116.02618'));
  assert.ok(!codes('京东物流发布财报').includes('105.JD'));
  assert.ok(codes('Meta发布财报，Metaverse业务亏损').includes('105.META'));
});

test('长名称优先，腾讯音乐不误标腾讯控股', () => {
  const c = codes('腾讯音乐发布财报');
  assert.ok(c.includes('106.TME'));
  assert.ok(!c.includes('116.00700'));
});

test('实体列表输出对象形式的标的', () => {
  const apple = globalEntityList().find((x) => x.name === '苹果');
  assert.deepEqual(apple.symbols[0], { code: '105.AAPL', name: '苹果' });
});

test('resolveSymbol 支持全球名称、ticker 与显式代码', () => {
  assert.equal(resolveSymbol('腾讯控股多少钱')[0].code, '116.00700');
  assert.equal(resolveSymbol('00700 走势')[0].code, '116.00700');
  assert.equal(resolveSymbol('105.AAPL 行情')[0].code, '105.AAPL');
  assert.equal(resolveSymbol('AAPL 走势')[0].code, '105.AAPL');
  assert.equal(resolveSymbol('苹果期货大涨').length, 0);
});

test('tagIntel 合并全球标的并支持自选加权', () => {
  const item = {
    id: 'x:global',
    kind: 'news',
    source: '测试',
    title: '英伟达业绩超预期，苹果与特斯拉同步上涨',
    body: '',
    published_at: '2026-11-16 10:00:00',
  };
  const plain = tagIntel(item, {});
  assert.ok(plain.symbols.some((s) => s.code === '105.NVDA'));
  const boosted = tagIntel(item, { watchCodes: new Set(['105.NVDA']) });
  assert.ok(boosted.importance > plain.importance);
});

test('扩充实体覆盖港股、美股与双重上市', () => {
  assert.ok(codes('中国海洋石油发布财报').includes('116.00883'));
  assert.ok(codes('中国石化发布公告').includes('116.00386'));
  assert.ok(codes('联想集团发布财报').includes('116.00992'));
  assert.ok(codes('超微电脑发布财报').includes('105.SMCI'));
  assert.ok(codes('通用电气上调指引').includes('106.GE'));
  const beike = codes('贝壳找房发布财报');
  assert.ok(beike.includes('106.BEKE'));
  assert.ok(beike.includes('116.02423'));
  assert.ok(globalEntityList().length >= 110);
});

test('扩充实体不引入通用词误标', () => {
  assert.ok(!codes('中国银行业协会发布报告').includes('116.03988'));
  assert.ok(!codes('联想是一种心理过程').includes('116.00992'));
  assert.ok(!codes('海底捞月一场空').includes('116.06862'));
  assert.ok(!codes('新应用材料技术取得突破').includes('105.AMAT'));
  assert.ok(!codes('百事通发布公告').includes('105.PEP'));
});
