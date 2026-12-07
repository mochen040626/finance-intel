import test from 'node:test';
import assert from 'node:assert/strict';
import { clsSign, mapClsItem } from '../src/sources/cls.js';

test('财联社签名与网页端算法一致', () => {
  const params = { app: 'CailianpressWeb', category: '', last_time: 0, os: 'web', refresh_type: 1, rn: 20, sv: '8.7.9' };
  assert.equal(clsSign(params), '398301a62ba8172c85cd08675803d8ba');
  assert.notEqual(clsSign({ ...params, rn: 50 }), clsSign(params));
});

test('电报标题、正文、时间和链接规范化', () => {
  const item = mapClsItem({
    id: 2535572,
    title: '美股光通信板块盘前普跌',
    content: '【美股光通信板块盘前普跌】财联社11月16日电，Lumentum跌4.15%，康宁跌3.20%。',
    brief: '【美股光通信板块盘前普跌】财联社11月16日电，Lumentum跌4.15%，康宁跌3.20%。',
    ctime: 1794819827,
    level: 'C',
    is_ad: 0,
  });
  assert.equal(item.id, 'cls:2535572');
  assert.equal(item.source, '财联社电报');
  assert.equal(item.title, '美股光通信板块盘前普跌');
  assert.ok(!item.body.startsWith('【'));
  assert.ok(item.published_at.startsWith('2026-'));
  assert.equal(item.url, 'https://www.cls.cn/detail/2535572');
});

test('无标题电报从方括号或正文前缀提取标题', () => {
  const bracket = mapClsItem({
    id: 1,
    title: '',
    content: '【美股存储板块盘前普跌】财联社11月16日电，闪迪跌超4%。',
    ctime: 1794819827,
  });
  assert.equal(bracket.title, '美股存储板块盘前普跌');
  const plain = mapClsItem({
    id: 2,
    title: '',
    content: '财联社11月16日电，道琼斯指数期货转涨，纳斯达克100指数期货跌幅收窄至0.7%。',
    ctime: 1794819827,
  });
  assert.ok(plain.title.startsWith('道琼斯指数期货转涨'));
  assert.ok(!plain.title.startsWith('财联社'));
});

test('stock_list 映射 A/HK/US 标的，未知代码跳过', () => {
  const item = mapClsItem({
    id: 3,
    title: '测试电报',
    content: '测试电报正文',
    ctime: 1794819827,
    stock_list: [
      { StockID: 'sz002851', name: '麦格米特' },
      { StockID: 'hk00700', name: '腾讯控股' },
      { StockID: 'usAAPL', name: '苹果' },
      { StockID: 'usFOOBAR', name: '未知' },
    ],
  });
  const codes = item.symbols.map((s) => s.code);
  assert.deepEqual(codes, ['002851', '116.00700', '105.AAPL']);
});

test('广告与过短内容被过滤', () => {
  assert.equal(mapClsItem({ id: 4, title: '广告', is_ad: 1 }), null);
  assert.equal(mapClsItem({ id: 5, title: '短', content: '短' }), null);
  assert.ok(mapClsItem({ id: 6, title: '正常标题', is_ad: 0 }));
});
