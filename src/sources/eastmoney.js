import { fetchJson } from '../http.js';
import { num, normalizeTime, sleep, stripHtml, toBeijing } from '../utils.js';

const PUSH = 'https://push2.eastmoney.com/api/qt';
const PUSH_HIS = 'https://push2his.eastmoney.com/api/qt/stock/kline/get';

export function marketOf(code) {
  return /^[569]/.test(String(code)) ? 1 : 0;
}

export function secidOf(code) {
  return `${marketOf(code)}.${code}`;
}

export const INDICES = [
  { code: '000001', name: '上证指数', secid: '1.000001' },
  { code: '399001', name: '深证成指', secid: '0.399001' },
  { code: '399006', name: '创业板指', secid: '0.399006' },
  { code: '000300', name: '沪深300', secid: '1.000300' },
  { code: '000688', name: '科创50', secid: '1.000688' },
  { code: '399905', name: '中证500', secid: '0.399905' },
  { code: '000016', name: '上证50', secid: '1.000016' },
];

const QUOTE_FIELDS = [
  'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f12', 'f13', 'f14', 'f15', 'f16',
  'f17', 'f18', 'f20', 'f21', 'f23', 'f62', 'f100', 'f184', 'f104', 'f105', 'f106',
].join(',');

function mapQuote(d) {
  const market = num(d.f13);
  const currency = market === 116 ? 'HKD' : [105, 106, 107, 153].includes(market) ? 'USD' : 'CNY';
  return {
    code: String(d.f12),
    market,
    currency,
    name: d.f14,
    price: num(d.f2),
    change: num(d.f4),
    changePct: num(d.f3),
    open: num(d.f17),
    high: num(d.f15),
    low: num(d.f16),
    prevClose: num(d.f18),
    volume: num(d.f5),
    amount: num(d.f6),
    turnover: num(d.f8),
    volumeRatio: num(d.f10),
    amplitude: num(d.f7),
    pe: num(d.f9),
    pb: num(d.f23),
    totalMarketCap: num(d.f20),
    floatMarketCap: num(d.f21),
    mainNetInflow: num(d.f62),
    mainNetPct: num(d.f184),
    industry: d.f100 && d.f100 !== '-' ? d.f100 : null,
    upCount: num(d.f104),
    downCount: num(d.f105),
    flatCount: num(d.f106),
  };
}

export async function quoteMany(codesOrSecids) {
  const secids = [...new Set(codesOrSecids.map((x) => (typeof x === 'string' ? secidOf(x) : x.secid)))];
  if (!secids.length) return [];
  const url = `${PUSH}/ulist.np/get?fltt=2&invt=2&secids=${secids.join(',')}&fields=${QUOTE_FIELDS}`;
  const json = await fetchJson(url, { extraHeaders: { Referer: 'https://quote.eastmoney.com/' } });
  const diff = json?.data?.diff;
  if (!diff) return [];
  return (Array.isArray(diff) ? diff : Object.values(diff)).map(mapQuote);
}

export async function quoteOne(code) {
  const list = await quoteMany([String(code)]);
  return list[0] || null;
}

export async function indexQuotes() {
  const list = await quoteMany(INDICES);
  return list.map((q) => {
    const meta = INDICES.find((i) => i.code === q.code) || {};
    return { ...q, secid: meta.secid, indexName: meta.name };
  });
}

export async function searchRemote(keyword, limit = 12) {
  const url = `https://searchapi.eastmoney.com/api/suggest/get?input=${encodeURIComponent(keyword)}&type=14&token=D43BF722C8E33BDC906FB84D85E326E8&count=${limit}`;
  const json = await fetchJson(url);
  const rows = json?.QuotationCodeTable?.Data || [];
  return rows.map((r) => ({
    code: String(r.Code),
    name: r.Name,
    market: num(r.MktNum),
    pinyin: r.PinYin,
    classify: r.Classify,
    securityType: r.SecurityTypeName,
    secid: r.QuoteID || secidOf(r.Code),
  }));
}

export async function kline(code, { period = 101, adjust = 1, limit = 250 } = {}) {
  const sid = typeof code === 'object' && code.secid ? code.secid : secidOf(code);
  const url = `${PUSH_HIS}?secid=${sid}&klt=${period}&fqt=${adjust}&lmt=${limit}&end=20500101&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61`;
  const json = await fetchJson(url, { extraHeaders: { Referer: 'https://quote.eastmoney.com/' } });
  const data = json?.data;
  if (!data || !Array.isArray(data.klines)) return [];
  return data.klines.map((line) => {
    const [date, open, close, high, low, volume, amount, amplitude, pct, change, turnover] = line.split(',');
    return {
      date,
      open: num(open),
      close: num(close),
      high: num(high),
      low: num(low),
      volume: num(volume),
      amount: num(amount),
      amplitude: num(amplitude),
      pct: num(pct),
      change: num(change),
      turnover: num(turnover),
    };
  });
}

export async function sectorRank({ type = 'industry', limit = 12, order = 'desc' } = {}) {
  const fs = type === 'concept' ? 'm:90+t:3' : 'm:90+t:2';
  const url = `${PUSH}/clist/get?pn=1&pz=${limit}&po=${order === 'asc' ? 0 : 1}&np=1&fltt=2&invt=2&fid=f62&fs=${fs}&fields=f12,f14,f3,f62,f184,f66,f69,f204,f205`;
  const json = await fetchJson(url, { extraHeaders: { Referer: 'https://quote.eastmoney.com/center/boardlist.html' } });
  const diff = json?.data?.diff;
  if (!diff) return [];
  return (Array.isArray(diff) ? diff : Object.values(diff)).map((d) => ({
    code: d.f12,
    name: d.f14,
    changePct: num(d.f3),
    mainNetInflow: num(d.f62),
    mainNetPct: num(d.f184),
    superNetInflow: num(d.f66),
    leaderName: d.f204 || null,
    leaderCode: d.f205 || null,
  }));
}

function newsColumn(column = 350) {
  return `https://np-listapi.eastmoney.com/comm/web/getNewsByColumns?client=web&biz=web_news_col&column=${column}&order=1&needInteractData=0&page_index=1&page_size=50&req_trace=${Date.now()}`;
}

export async function newsFeed({ column = 350, limit = 50 } = {}) {
  const json = await fetchJson(newsColumn(column));
  const list = json?.data?.list || [];
  return list.slice(0, limit).map((n) => ({
    id: `emnews:${n.code}`,
    kind: 'news',
    source: n.mediaName || '东方财富',
    title: stripHtml(n.title),
    body: stripHtml(n.summary || ''),
    url: n.uniqueUrl || n.url || '',
    published_at: normalizeTime(n.showTime || n.realSort),
    extra: { column },
  }));
}

export async function marketNews(limit = 50) {
  const [main, global] = await Promise.allSettled([newsFeed({ column: 350, limit }), newsFeed({ column: 351, limit: 20 })]);
  const rows = [];
  if (main.status === 'fulfilled') rows.push(...main.value);
  if (global.status === 'fulfilled') rows.push(...global.value);
  return rows;
}

export async function announcements({ code = null, limit = 30 } = {}) {
  const listParam = code ? `&stock_list=${encodeURIComponent(String(code))}` : '';
  const url = `https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=${limit}&page_index=1&ann_type=A&client_source=web${listParam}`;
  const json = await fetchJson(url, { extraHeaders: { Referer: 'https://data.eastmoney.com/notices/' } });
  const list = json?.data?.list || [];
  return list
    .map((a) => {
      const aCode = (a.codes || []).find((c) => c.ann_type && c.ann_type.includes('A')) || a.codes?.[0] || {};
      const stockCode = String(aCode.stock_code || '');
      return {
        id: `ann:${a.art_code}`,
        kind: 'announcement',
        source: '交易所公告',
        title: stripHtml(a.title || a.title_ch),
        body: `【${aCode.short_name || ''}】${(a.columns || []).map((c) => c.column_name).join(' / ')}`,
        url: stockCode && a.art_code ? `https://data.eastmoney.com/notices/detail/${stockCode}/${a.art_code}.html` : '',
        published_at: normalizeTime(a.display_time || a.notice_date || a.sort_date),
        symbols: stockCode ? [{ code: stockCode, name: aCode.short_name || '' }] : [],
        extra: { artCode: a.art_code, columns: (a.columns || []).map((c) => c.column_name) },
      };
    })
    .filter((a) => a.title);
}

export async function reports({ limit = 30, code = null } = {}) {
  const end = toBeijing().slice(0, 10);
  const begin = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const url = `https://reportapi.eastmoney.com/report/list?industryCode=*&pageSize=${limit}&industry=*&rating=&ratingChange=&beginTime=${begin}&endTime=${end}&pageNo=1&fields=&qType=0&orgCode=&code=${code || '*'}&rcode=&p=1&pageNum=1`;
  const json = await fetchJson(url, { extraHeaders: { Referer: 'https://data.eastmoney.com/report/' } });
  const list = json?.data || [];
  return list.map((r) => {
    const rating = r.emRatingName || r.emRatingVal || '';
    const eps = r.predictThisYearEps ? `今EPS ${r.predictThisYearEps}` : '';
    const pe = r.predictThisYearPe ? `PE ${r.predictThisYearPe}` : '';
    return {
      id: `report:${r.infoCode}`,
      kind: 'report',
      source: r.orgSName || r.orgName || '券商研报',
      title: stripHtml(r.title),
      body: `${r.stockName || ''}｜${rating}${eps ? `｜${eps}` : ''}${pe ? `｜${pe}` : ''}`,
      url: r.infoCode ? `https://data.eastmoney.com/report/zw_stock.jshtml?infocode=${r.infoCode}` : '',
      published_at: normalizeTime(r.publishDate),
      symbols: r.stockCode ? [{ code: String(r.stockCode), name: r.stockName || '' }] : [],
      extra: { rating, org: r.orgSName, industry: r.indvInduName || null },
    };
  });
}

export async function fullStockList() {
  const base = `${PUSH}/clist/get?pn=1&pz=100&po=1&np=1&fltt=2&invt=2&fid=f3&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f12,f13,f14,f100`;
  const first = await fetchJson(base, { timeout: 20000, extraHeaders: { Referer: 'https://quote.eastmoney.com/' } });
  const total = num(first?.data?.total, 0);
  const pages = Math.max(1, Math.ceil(total / 100));
  const rows = [];
  const pushRows = (diff) => {
    if (!diff) return;
    for (const d of (Array.isArray(diff) ? diff : Object.values(diff))) {
      if (!d.f14) continue;
      rows.push({
        code: String(d.f12),
        market: num(d.f13),
        name: d.f14,
        industry: d.f100 && d.f100 !== '-' ? d.f100 : null,
      });
    }
  };
  pushRows(first?.data?.diff);
  // 东财 clist 单页最多 100 条；低频小并发，避免触发限流
  for (let start = 2; start <= pages; start += 2) {
    const batch = [];
    for (let pn = start; pn < Math.min(start + 2, pages + 1); pn++) {
      batch.push(
        fetchJson(base.replace('pn=1', `pn=${pn}`), { timeout: 20000, extraHeaders: { Referer: 'https://quote.eastmoney.com/' } })
          .then((j) => pushRows(j?.data?.diff))
          .catch(() => null),
      );
    }
    await Promise.all(batch);
    await sleep(220);
  }
  if (total > 1000 && rows.length < total * 0.9) {
    throw new Error(`股票列表不完整：${rows.length}/${total}`);
  }
  return rows;
}

export async function limitPoolCounts() {
  const date = toBeijing().slice(0, 10).replace(/-/g, '');
  const common = `ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=1&date=${date}`;
  const [up, down] = await Promise.allSettled([
    fetchJson(`https://push2ex.eastmoney.com/getTopicZTPool?${common}&sort=fbt:asc`),
    fetchJson(`https://push2ex.eastmoney.com/getTopicDTPool?${common}&sort=fund:asc`),
  ]);
  return {
    limitUp: up.status === 'fulfilled' ? num(up.value?.data?.tc) : null,
    limitDown: down.status === 'fulfilled' ? num(down.value?.data?.tc) : null,
  };
}

export async function marketBreadth() {
  const url = `${PUSH}/ulist.np/get?fltt=2&invt=2&secids=1.000001,0.399001&fields=f12,f14,f104,f105,f106`;
  const json = await fetchJson(url, { timeout: 15000, extraHeaders: { Referer: 'https://quote.eastmoney.com/' } });
  const diff = json?.data?.diff;
  if (!diff) return null;
  const list = Array.isArray(diff) ? diff : Object.values(diff);
  const up = list.reduce((a, d) => a + (num(d.f104, 0) || 0), 0);
  const down = list.reduce((a, d) => a + (num(d.f105, 0) || 0), 0);
  const flat = list.reduce((a, d) => a + (num(d.f106, 0) || 0), 0);
  if (!up && !down) return null;
  let limits = { limitUp: null, limitDown: null };
  try {
    limits = await limitPoolCounts();
  } catch {
    // 涨跌停统计失败不影响主数据
  }
  return {
    total: up + down + flat,
    up,
    down,
    flat,
    limitUp: limits.limitUp,
    limitDown: limits.limitDown,
    scope: '沪深两市（指数涨跌家数）',
  };
}

export async function sectorOfStock(code) {
  const q = await quoteOne(code);
  return q?.industry || null;
}
