import { fetchJson } from '../http.js';
import { normalizeTime, toBeijing } from '../utils.js';
import { SEC_CIK_EXTRA } from './sec-cik-extra.js';

const TICKERS = 'https://www.sec.gov/files/company_tickers_exchange.json';
const SUBMISSIONS = 'https://data.sec.gov/submissions';
export const SEC_UA = 'finance-intel/0.6 (personal local research)';

const FORM_LABELS = {
  '10-K': '年报',
  '10-K/A': '年报修订',
  '10-Q': '季报',
  '10-Q/A': '季报修订',
  '8-K': '重大事项',
  '8-K/A': '重大事项修订',
  '20-F': '年报',
  '20-F/A': '年报修订',
  '6-K': '临时公告',
  '6-K/A': '临时公告修订',
  '40-F': '年报',
  '40-F/A': '年报修订',
};

const KEEP_FORMS = new Set(Object.keys(FORM_LABELS));

// 大文件 ticker 表在代理下可能超时；这些 CIK 均已用 data.sec.gov/submissions 核对。
const SEC_CIK_BASE = {
  AAPL: { cik: '320193', name: 'Apple Inc.' },
  MSFT: { cik: '789019', name: 'MICROSOFT CORP' },
  NVDA: { cik: '1045810', name: 'NVIDIA CORP' },
  TSLA: { cik: '1318605', name: 'Tesla, Inc.' },
  AMZN: { cik: '1018724', name: 'AMAZON COM INC' },
  GOOGL: { cik: '1652044', name: 'Alphabet Inc.' },
  GOOG: { cik: '1652044', name: 'Alphabet Inc.' },
  META: { cik: '1326801', name: 'Meta Platforms, Inc.' },
  NFLX: { cik: '1065280', name: 'NETFLIX INC' },
  INTC: { cik: '50863', name: 'INTEL CORP' },
  QCOM: { cik: '804328', name: 'QUALCOMM INC/DE' },
  AVGO: { cik: '1730168', name: 'Broadcom Inc.' },
  TSM: { cik: '1046179', name: 'TAIWAN SEMICONDUCTOR MANUFACTURING CO LTD' },
  MU: { cik: '723125', name: 'MICRON TECHNOLOGY INC' },
  ORCL: { cik: '1341439', name: 'ORACLE CORP' },
  BA: { cik: '12927', name: 'BOEING CO' },
  KO: { cik: '21344', name: 'COCA COLA CO' },
  MCD: { cik: '63908', name: 'MCDONALDS CORP' },
  DIS: { cik: '1744489', name: 'Walt Disney Co' },
  JPM: { cik: '19617', name: 'JPMORGAN CHASE & CO' },
  GS: { cik: '886982', name: 'GOLDMAN SACHS GROUP INC' },
  C: { cik: '831001', name: 'CITIGROUP INC' },
  BAC: { cik: '70858', name: 'BANK OF AMERICA CORP /DE/' },
  PDD: { cik: '1737806', name: 'PDD Holdings Inc.' },
  ASML: { cik: '937966', name: 'ASML HOLDING NV' },
  AMD: { cik: '2488', name: 'ADVANCED MICRO DEVICES INC' },
  NVO: { cik: '353278', name: 'NOVO NORDISK A S' },
  LLY: { cik: '59478', name: 'ELI LILLY & Co' },
  PFE: { cik: '78003', name: 'PFIZER INC' },
  JNJ: { cik: '200406', name: 'JOHNSON & JOHNSON' },
  XOM: { cik: '34088', name: 'EXXON MOBIL CORP' },
  CVX: { cik: '93410', name: 'CHEVRON CORP' },
  GM: { cik: '1467858', name: 'General Motors Co' },
  CSCO: { cik: '858877', name: 'CISCO SYSTEMS, INC.' },
  IBM: { cik: '51143', name: 'INTERNATIONAL BUSINESS MACHINES CORP' },
  BABA: { cik: '1577552', name: 'Alibaba Group Holding Ltd' },
  JD: { cik: '1549802', name: 'JD.com, Inc.' },
  NTES: { cik: '1110646', name: 'NetEase, Inc.' },
  BIDU: { cik: '1329099', name: 'Baidu, Inc.' },
  TME: { cik: '1744676', name: 'Tencent Music Entertainment Group' },
  LI: { cik: '1791706', name: 'Li Auto Inc.' },
  XPEV: { cik: '1810997', name: 'XPENG INC.' },
  NIO: { cik: '1736541', name: 'NIO Inc.' },
  HSBC: { cik: '1089113', name: 'HSBC HOLDINGS PLC' },
};

export const SEC_CIK_FALLBACK = { ...SEC_CIK_BASE, ...SEC_CIK_EXTRA };

export async function fetchSecTickerMap() {
  const json = await fetchJson(TICKERS, { extraHeaders: { 'User-Agent': SEC_UA }, timeout: 15000, retries: 0 });
  const map = new Map();
  for (const row of json?.data || []) {
    if (!Array.isArray(row) || row.length < 3) continue;
    const [cik, name, ticker, exchange] = row;
    if (!ticker) continue;
    const key = String(ticker).toUpperCase();
    map.set(key, {
      cik: String(cik),
      name: String(name || ''),
      ticker: key,
      exchange: String(exchange || ''),
    });
  }
  return map;
}

function secTime(s) {
  if (!s) return toBeijing();
  const d = new Date(String(s).includes('T') ? s : `${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) ? toBeijing(d) : normalizeTime(s);
}

export function mapSecFiling(row, { cik, name, ticker, symbols }) {
  const form = String(row?.form || '').toUpperCase();
  if (!KEEP_FORMS.has(form)) return null;
  const accession = String(row.accessionNumber || '');
  if (!accession) return null;
  const label = FORM_LABELS[form] || '公告';
  const desc = String(row.primaryDocDescription || '').replace(/^FORM\s+/i, '').trim();
  const suffix = desc && desc.toUpperCase() !== form ? `：${desc}` : '';
  const title = `${name}（${ticker}）${label} ${form}${suffix}`.slice(0, 200);
  const cikNum = String(Number(cik));
  const accessionPath = accession.replace(/-/g, '');
  const primary = String(row.primaryDocument || '');
  const url = primary
    ? `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accessionPath}/${primary}`
    : `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accessionPath}/`;
  const body = [
    `SEC ${form}`,
    `披露日期 ${row.filingDate || ''}`,
    `报告期 ${row.reportDate || '—'}`,
    desc,
    `accession ${accession}`,
  ]
    .filter(Boolean)
    .join('｜');
  const id = `sec:${accession}`;
  return {
    id,
    kind: 'announcement',
    source: 'SEC EDGAR',
    title,
    body,
    url,
    published_at: secTime(row.acceptanceDateTime || row.filingDate),
    symbols,
    dedupe_key: id,
    extra: {
      form,
      accessionNumber: accession,
      cik: String(cik),
      primaryDocument: primary,
      items: row.items || '',
    },
  };
}

export async function secFilings({ cik, name, ticker, symbols, limit = 5 }) {
  const url = `${SUBMISSIONS}/CIK${String(cik).padStart(10, '0')}.json`;
  const json = await fetchJson(url, { extraHeaders: { 'User-Agent': SEC_UA }, timeout: 30000 });
  const recent = json?.filings?.recent;
  if (!recent?.form) return [];
  const out = [];
  for (let i = 0; i < recent.form.length && out.length < limit; i++) {
    const item = mapSecFiling(
      {
        form: recent.form[i],
        filingDate: recent.filingDate?.[i],
        reportDate: recent.reportDate?.[i],
        acceptanceDateTime: recent.acceptanceDateTime?.[i],
        accessionNumber: recent.accessionNumber?.[i],
        primaryDocument: recent.primaryDocument?.[i],
        primaryDocDescription: recent.primaryDocDescription?.[i],
        items: recent.items?.[i],
      },
      { cik, name, ticker, symbols },
    );
    if (item) out.push(item);
  }
  return out;
}
