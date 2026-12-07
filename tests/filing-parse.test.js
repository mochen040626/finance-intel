import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cnNumber,
  classifyHkexTitle,
  decodeEntities,
  normalizeOcrText,
  parseCellNumber,
  parseChinesePeriod,
  parseHkexDocument,
  parseHkexHtml,
  parseHkexPdfText,
  parseSecFilingText,
} from '../src/intel/filing-parse.js';
import { extractXbrlFacts } from '../src/sources/sec-xbrl.js';

const SEC_HTML = `
<html><body>
<p>UNITED STATES SECURITIES AND EXCHANGE COMMISSION</p>
<p>(In millions, except per share amounts)</p>
<table>
  <tr><td></td><td>2026</td><td>2025</td></tr>
  <tr><td>Total net sales</td><td>$ 416,161</td><td>$ 391,035</td></tr>
  <tr><td>Gross profit</td><td>191,000</td><td>180,000</td></tr>
  <tr><td>Operating income</td><td>123,000</td><td>120,000</td></tr>
  <tr><td>Net income</td><td>$ 93,736</td><td>$ 96,995</td></tr>
  <tr><td>Diluted earnings per share</td><td>$ 6.13</td><td>$ 6.20</td></tr>
  <tr><td>Total assets</td><td>365,000</td><td>350,000</td></tr>
</table>
<p>Item 1A. Risk Factors</p>
<p>${'The company faces intense competition, supply chain constraints, regulatory scrutiny and foreign exchange volatility that could materially affect results. '.repeat(4)}</p>
<p>Item 1B. Unresolved Staff Comments</p>
<p>The company expects full year revenue growth of 8% to 10% and anticipates gross margin of about 46%.</p>
</body></html>`;

const HK_HTML = `
<html><body><p>（千港元）</p>
<table>
  <tr><td>收入</td><td>123,400</td><td>110,000</td></tr>
  <tr><td>毛利</td><td>60,000</td><td>55,000</td></tr>
  <tr><td>本公司擁有人應佔溢利</td><td>18,000</td><td>16,500</td></tr>
</table>
</body></html>`;

test('HTML 实体与单元格数字解析', () => {
  assert.equal(decodeEntities('A&amp;B&#160;&#8212;'), 'A&B —');
  assert.equal(parseCellNumber('$ 416,161'), 416161);
  assert.equal(parseCellNumber('(1,234)'), -1234);
  assert.equal(parseCellNumber('—'), null);
  assert.equal(parseCellNumber('2026'), 2026);
});

test('SEC 10-K 抽取收入、净利、EPS 与规模', () => {
  const parsed = parseSecFilingText(SEC_HTML, { form: '10-K', title: '测试 10-K' });
  assert.equal(parsed.kind, 'financial');
  const revenue = parsed.metrics.find((m) => m.key === 'revenue');
  const netIncome = parsed.metrics.find((m) => m.key === 'netIncome');
  const eps = parsed.metrics.find((m) => m.key === 'dilutedEps');
  assert.ok(revenue);
  assert.equal(revenue.values[0].value, 416161e6);
  assert.equal(netIncome.values[0].value, 93736e6);
  assert.equal(eps.values[0].reported, 6.13);
  assert.equal(eps.scale, 1);
  assert.equal(revenue.currency, 'USD');
  assert.ok(parsed.riskFactors?.text.includes('intense competition'));
  assert.ok(parsed.guidance.some((g) => /expects full year revenue growth/.test(g.text)));
});

test('SEC 非财报表单只抽事件条目，不编造数字', () => {
  const parsed = parseSecFilingText('<html><body><p>Item 2.02 Results of Operations and Financial Condition</p><p>On November 1, 2026 the company issued a press release.</p></body></html>', {
    form: '8-K',
    title: '8-K',
  });
  assert.equal(parsed.kind, 'event');
  assert.equal(parsed.metrics.length, 0);
  assert.ok(parsed.items.some((x) => x.includes('Item 2.02')));
});

test('EPS 只取 per share 上下文，不把加权平均股数的 Diluted 行当 EPS', () => {
  const html = `
  <html><body><p>(In millions)</p>
  <table>
    <tr><td>Weighted average shares outstanding</td><td>1,143.4</td></tr>
    <tr><td>Diluted</td><td>1,143.4</td></tr>
  </table>
  <table>
    <tr><td colspan="2">Earnings per share</td></tr>
    <tr><td>Diluted</td><td>1.14</td></tr>
  </table>
  </body></html>`;
  const parsed = parseSecFilingText(html, { form: '10-K', title: 'EPS 测试' });
  const eps = parsed.metrics.find((m) => m.key === 'dilutedEps');
  assert.ok(eps);
  assert.equal(eps.values[0].reported, 1.14);
});

test('EPS 支持「Earnings per share — diluted」并跳过加权平均股数', () => {
  const html = `
  <html><body><p>(In millions, except per share data)</p>
  <table>
    <tr><td>Total net revenues</td><td>$</td><td>37,910.6</td></tr>
    <tr><td>Earnings per share — basic</td><td>$</td><td>2.22</td></tr>
    <tr><td>Earnings per share — diluted</td><td>$</td><td>2.21</td></tr>
    <tr><td>Weighted average shares outstanding:</td><td></td><td></td></tr>
    <tr><td>Diluted</td><td></td><td>1,143.4</td></tr>
  </table>
  </body></html>`;
  const parsed = parseSecFilingText(html, { form: '10-K', title: 'SBUX EPS 测试' });
  const eps = parsed.metrics.find((m) => m.key === 'dilutedEps');
  const revenue = parsed.metrics.find((m) => m.key === 'revenue');
  assert.ok(eps);
  assert.equal(eps.values[0].reported, 2.21);
  assert.equal(eps.currency, 'USD');
  assert.equal(revenue.currency, 'USD');
});

test('SEC 10-K 抽取 MD&A、分部表与指引表', () => {
  const html = `
  <html><body>
  <p>Item 7. Management's Discussion and Analysis of Financial Condition and Results of Operations</p>
  <p>Results of operations: total revenue increased 9% to $12.5 billion, driven by cloud growth and stronger advertising demand across all major regions. The cloud segment revenue increased 20% to $1.2 billion, while the advertising segment grew 5%.</p>
  <table>
    <tr><td>Segment</td><td>2026</td><td>2025</td></tr>
    <tr><td>Cloud</td><td>1,200</td><td>1,000</td></tr>
    <tr><td>Advertising</td><td>800</td><td>760</td></tr>
  </table>
  <p>Guidance: The company expects full year revenue growth of 8% to 10%.</p>
  <table>
    <tr><td>Metric</td><td>FY2027 Outlook</td></tr>
    <tr><td>Revenue growth</td><td>8%</td></tr>
    <tr><td>Operating margin</td><td>25%</td></tr>
  </table>
  <p>Item 8. Financial Statements and Supplementary Data</p>
  </body></html>`;
  const parsed = parseSecFilingText(html, { form: '10-K', title: 'MD&A 测试' });
  assert.ok(parsed.mda);
  assert.ok(parsed.mda.text.includes('Results of operations'));
  assert.equal(parsed.mda.length > 100, true);
  assert.ok(parsed.segments.length >= 1);
  assert.ok(parsed.segments[0].rows.some((r) => r.join(' ').includes('Cloud')));
  assert.ok(parsed.guidanceTables.length >= 1);
  assert.ok(parsed.guidanceTables[0].rows.some((r) => r.join(' ').includes('Revenue growth')));
  assert.ok(parsed.segmentNarrative.length >= 1);
  assert.ok(parsed.segmentNarrative[0].text.includes('cloud'));
});

test('SEC 8-K 不生成 MD&A / 分部表', () => {
  const parsed = parseSecFilingText('<html><body><p>Item 7. Management\'s Discussion and Analysis</p><p>short</p></body></html>', { form: '8-K', title: '8-K' });
  assert.equal(parsed.mda, null);
  assert.deepEqual(parsed.segments, []);
});

test('EPS 取「Diluted earnings per share」下的净利润，不把股份数当 EPS', () => {
  const html = `
  <html><body><p>(In millions, except per share data)</p>
  <table>
    <tr><td>Year Ended</td></tr>
    <tr><td>2026</td><td>2025</td><td>2024</td></tr>
    <tr><td>Net income</td><td>$</td><td>13,628</td><td>$</td><td>5,541</td><td>$</td><td>10,142</td></tr>
    <tr><td>Basic earnings per share:</td></tr>
    <tr><td>Continuing operations</td><td>$</td><td>12.81</td><td>$</td><td>5.05</td><td>$</td><td>9.06</td></tr>
    <tr><td>Net income</td><td>$</td><td>12.81</td><td>$</td><td>5.05</td><td>$</td><td>9.09</td></tr>
    <tr><td>Diluted earnings per share:</td></tr>
    <tr><td>Continuing operations</td><td>$</td><td>12.70</td><td>$</td><td>5.01</td><td>$</td><td>8.94</td></tr>
    <tr><td>Net income</td><td>$</td><td>12.70</td><td>$</td><td>5.01</td><td>$</td><td>8.97</td></tr>
    <tr><td>Shares used in per share calculations:</td></tr>
    <tr><td>Basic</td><td>1,064</td><td>1,096</td><td>1,116</td></tr>
    <tr><td>Diluted</td><td>1,073</td><td>1,105</td><td>1,130</td></tr>
  </table>
  </body></html>`;
  const parsed = parseSecFilingText(html, { form: '10-K', title: 'QCOM 风格 EPS' });
  const eps = parsed.metrics.find((m) => m.key === 'dilutedEps');
  assert.ok(eps);
  assert.equal(eps.values[0].reported, 12.7);
  assert.ok(eps.values[0].column.includes('2026'));
  assert.equal(eps.values[0].value, 12.7);
});

test('港交所 PDF 显式降级，保留分类与报告期', () => {
  const parsed = parseHkexDocument({
    title: '腾讯控股：截至二零二六年六月三十日止六個月中期業績',
    fileLink: 'https://www1.hkexnews.hk/x/202608010001.pdf',
    contentType: 'application/pdf',
  });
  assert.equal(parsed.available, false);
  assert.equal(parsed.category, '业绩公告');
  assert.equal(parsed.period.endDate, '2026-06-30');
  assert.ok(parsed.reason.includes('PDF'));
});

test('港交所 PDF OCR 文本：清洗中文字间空格、保留分类，不抽结构化数字', () => {
  const raw = '香 港 交 易 所 公 告\n本 公 司 截 至 二 零 二 六 年 九 月 三 十 日 止 三 個 月 業 績\n收 入 為 人 民 幣 2,195 百 萬 元';
  assert.equal(normalizeOcrText(raw).includes('香港交易所公告'), true);
  assert.ok(normalizeOcrText(raw).includes('收入為人民幣 2,195 百萬元') || normalizeOcrText(raw).includes('收入为人民币 2,195 百万元'));
  const parsed = parseHkexPdfText(raw, {
    title: '贝壳控股：截至二零二六年九月三十日止三個月業績',
    fileLink: 'https://www1.hkexnews.hk/x/a.pdf',
    ocr: { language: 'zh-Hans-CN', pages: 3, read: 2, errors: 0 },
  });
  assert.equal(parsed.available, true);
  assert.equal(parsed.source, 'hkex-pdf-ocr');
  assert.equal(parsed.category, '业绩公告');
  assert.equal(parsed.period.endDate, '2026-09-30');
  assert.equal(parsed.metrics.length, 0);
  assert.ok(parsed.text.includes('香港交易所公告'));
  assert.equal(parsed.ocr.approximate, true);
  assert.ok(parsed.warnings.some((w) => w.includes('OCR')));
  assert.equal(parsed.excerpt.length > 0, true);
});

test('港交所 HTML 财报科目与港元规模', () => {
  const parsed = parseHkexHtml(HK_HTML, { title: '测试：截至二零二六年九月三十日止三個月業績' });
  const revenue = parsed.metrics.find((m) => m.key === 'revenue');
  const netIncome = parsed.metrics.find((m) => m.key === 'netIncomeAttributable');
  assert.equal(revenue.values[0].value, 123400000);
  assert.equal(netIncome.values[0].value, 18000000);
  assert.equal(parsed.currency, 'HKD');
  assert.equal(parsed.period.endDate, '2026-09-30');
  assert.equal(parsed.period.periodLabel, '季度');
});

test('中文数字与公告分类', () => {
  assert.equal(cnNumber('二零二六'), 2026);
  assert.equal(cnNumber('三十'), 30);
  assert.equal(cnNumber('十二'), 12);
  assert.equal(classifyHkexTitle('截至二零二六年十月三十一日止之股份發行人的證券變動月報表'), '月报表');
  assert.equal(classifyHkexTitle('盈利警告'), '业绩预告');
  assert.equal(parseChinesePeriod('截至二零二六年十二月三十一日止年度全年業績').periodLabel, '年度');
});

test('SEC XBRL 兜底按 accession 抽取财报科目', () => {
  const accn = '0000063908-26-000083';
  const json = {
    facts: {
      'us-gaap': {
        Revenues: { units: { USD: [{ start: '2026-07-01', end: '2026-09-30', val: 7157000000, accn, fy: 2026, fp: 'Q3', form: '10-Q' }] } },
        NetIncomeLoss: { units: { USD: [{ start: '2026-07-01', end: '2026-09-30', val: 2486000000, accn, fy: 2026, fp: 'Q3', form: '10-Q' }] } },
        EarningsPerShareDiluted: { units: { 'USD/shares': [{ start: '2026-07-01', end: '2026-09-30', val: 3.51, accn, fy: 2026, fp: 'Q3', form: '10-Q' }] } },
        Assets: { units: { USD: [{ end: '2026-09-30', val: 60657000000, accn, fy: 2026, fp: 'Q3', form: '10-Q' }] } },
      },
    },
  };
  const parsed = extractXbrlFacts(json, { accession: accn, form: '10-Q' });
  assert.equal(parsed.available, true);
  assert.equal(parsed.source, 'sec-xbrl');
  assert.equal(parsed.metrics.find((m) => m.key === 'revenue').values[0].value, 7157000000);
  assert.equal(parsed.metrics.find((m) => m.key === 'dilutedEps').values[0].reported, 3.51);
  assert.equal(parsed.metrics.find((m) => m.key === 'totalAssets').values[0].period, 'instant');
  const missing = extractXbrlFacts(json, { accession: '0000000000-00-000000', form: '10-Q' });
  assert.equal(missing.available, false);
});
