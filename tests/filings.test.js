import test from 'node:test';
import assert from 'node:assert/strict';
import { mapSecFiling } from '../src/sources/sec.js';
import { mapHkexItem, parseHkexResult, parseHkexStockId } from '../src/sources/hkex.js';

const symbols = [{ code: '105.AAPL', name: '苹果' }];

test('SEC 公告映射表单、链接、时间与标的', () => {
  const item = mapSecFiling(
    {
      form: '10-K',
      filingDate: '2026-11-03',
      reportDate: '2026-09-26',
      acceptanceDateTime: '2026-11-03T21:05:15.000Z',
      accessionNumber: '0000320193-26-000026',
      primaryDocument: 'aapl-20260926.htm',
      primaryDocDescription: '10-K',
    },
    { cik: '320193', name: '苹果', ticker: 'AAPL', symbols },
  );
  assert.equal(item.id, 'sec:0000320193-26-000026');
  assert.equal(item.source, 'SEC EDGAR');
  assert.ok(item.title.includes('苹果') && item.title.includes('10-K'));
  assert.ok(!item.title.includes('10-K：10-K'));
  assert.equal(item.url, 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/aapl-20260926.htm');
  assert.equal(item.published_at, '2026-11-04 05:05:15');
  assert.deepEqual(item.symbols, symbols);
  assert.equal(item.dedupe_key, item.id);
});

test('SEC 过滤内部人表单与缺失 accession', () => {
  assert.equal(mapSecFiling({ form: '4', accessionNumber: 'x' }, { cik: '1', name: '测试', ticker: 'T', symbols }), null);
  assert.equal(mapSecFiling({ form: '10-Q' }, { cik: '1', name: '测试', ticker: 'T', symbols }), null);
});

test('港交所 stockId 前缀 JSONP 解析', () => {
  const info = parseHkexStockId('callback({"more":"1","stockInfo":[{"stockId":7609,"code":"00700","name":"騰訊控股"}]});');
  assert.deepEqual(info, { stockId: 7609, code: '00700', name: '騰訊控股' });
  assert.equal(parseHkexStockId('not jsonp'), null);
});

test('港交所公告结果与字段映射', () => {
  const raw = JSON.stringify([
    {
      NEWS_ID: '12401981',
      TITLE: '截至二零二六年十月三十一日止之股份發行人的證券變動月報表',
      LONG_TEXT: '月報表',
      SHORT_TEXT: '月報表<br/>',
      DATE_TIME: '05/11/2026 16:55',
      FILE_LINK: '/listedco/listconews/sehk/2026/1105/2026110501131_c.pdf',
      STOCK_CODE: '00700<br/>80700',
      FILE_INFO: '133KB',
    },
  ]);
  const rows = parseHkexResult({ result: raw });
  assert.equal(rows.length, 1);
  const item = mapHkexItem(rows[0], { name: '腾讯控股', symbols: [{ code: '116.00700', name: '腾讯控股' }] });
  assert.equal(item.id, 'hkex:12401981');
  assert.equal(item.source, '港交所披露易');
  assert.ok(item.title.startsWith('腾讯控股：'));
  assert.equal(item.published_at, '2026-11-05 16:55:00');
  assert.equal(item.url, 'https://www1.hkexnews.hk/listedco/listconews/sehk/2026/1105/2026110501131_c.pdf');
  assert.equal(item.symbols[0].code, '116.00700');
  assert.equal(item.dedupe_key, item.id);
});

test('港交所异常结果安全返回空', () => {
  assert.deepEqual(parseHkexResult({ result: 'not-json' }), []);
  assert.deepEqual(parseHkexResult({}), []);
});
