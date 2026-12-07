import { fetchJson, fetchText } from '../http.js';
import { bjDate, daysAgoBj, normalizeTime, stripHtml } from '../utils.js';

const HOST = 'https://www1.hkexnews.hk';
const PREFIX = `${HOST}/search/prefix.do`;
const SEARCH = `${HOST}/search/titleSearchServlet.do`;

export function parseHkexStockId(text) {
  const m = String(text || '').match(/\(([\s\S]*)\)\s*;?\s*$/);
  if (!m) return null;
  try {
    const json = JSON.parse(m[1]);
    const hit = (json.stockInfo || []).find((x) => x.stockId);
    return hit ? { stockId: hit.stockId, code: hit.code, name: hit.name } : null;
  } catch {
    return null;
  }
}

export async function hkexStockId(code) {
  const url = `${PREFIX}?${new URLSearchParams({ callback: 'callback', lang: 'ZH', type: 'A', name: code, market: 'SEHK' })}`;
  const text = await fetchText(url, {
    extraHeaders: { Referer: `${HOST}/search/titlesearch.xhtml` },
    timeout: 20000,
  });
  return parseHkexStockId(text);
}

export function parseHkexResult(json) {
  if (!json?.result) return [];
  try {
    const arr = JSON.parse(json.result);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function hkexTime(s) {
  const m = String(s || '').match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
  if (!m) return normalizeTime(s);
  return `${m[3]}-${m[2]}-${m[1]} ${m[4]}:${m[5]}:00`;
}

export function mapHkexItem(row, { name, symbols }) {
  const title0 = stripHtml(row?.TITLE || row?.LONG_TEXT || row?.SHORT_TEXT || '').trim();
  const fileLink = String(row?.FILE_LINK || '');
  if (!title0 || !fileLink) return null;
  const url = fileLink.startsWith('http') ? fileLink : `${HOST}${fileLink.startsWith('/') ? '' : '/'}${fileLink}`;
  const desc = stripHtml(row.LONG_TEXT || '');
  const short = stripHtml(row.SHORT_TEXT || '');
  const body = [short, desc, row.FILE_INFO ? `文件 ${row.FILE_INFO}` : ''].filter(Boolean).join('｜');
  const id = `hkex:${row.NEWS_ID}`;
  return {
    id,
    kind: 'announcement',
    source: '港交所披露易',
    title: `${name}：${title0}`.slice(0, 200),
    body,
    url,
    published_at: hkexTime(row.DATE_TIME),
    symbols,
    dedupe_key: id,
    extra: {
      newsId: String(row.NEWS_ID || ''),
      stockCode: stripHtml(row.STOCK_CODE || ''),
      fileType: row.FILE_TYPE || '',
      fileInfo: row.FILE_INFO || '',
    },
  };
}

export async function hkexFilings({ stockId, name, symbols, limit = 5, days = 180 }) {
  const params = {
    sortDir: '0',
    sortByOptions: 'DateTime',
    category: '0',
    market: 'SEHK',
    stockId: String(stockId),
    documentType: '-1',
    fromDate: daysAgoBj(days).replace(/-/g, ''),
    toDate: bjDate().replace(/-/g, ''),
    title: '',
    searchType: '0',
    t1code: '-2',
    t2Gcode: '-2',
    t2code: '-2',
    rowRange: String(Math.max(20, limit)),
    lang: 'ZH',
  };
  const json = await fetchJson(`${SEARCH}?${new URLSearchParams(params)}`, {
    extraHeaders: { Referer: `${HOST}/search/titlesearch.xhtml` },
    timeout: 30000,
  });
  const out = [];
  const seen = new Set();
  for (const row of parseHkexResult(json)) {
    const item = mapHkexItem(row, { name, symbols });
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}
