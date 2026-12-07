import crypto from 'node:crypto';
import { fetchJson } from '../http.js';
import { isGlobalSymbol, globalEntityName } from '../intel/global.js';
import { clamp, num, sleep, stripHtml, toBeijing } from '../utils.js';

const API = 'https://www.cls.cn/v1/roll/get_roll_list';
const APP = 'CailianpressWeb';
const SV = '8.7.9';
const PAGE_SIZE = 50;

// 与财联社网页端一致：sign = md5(sha1(按 key 排序的原始查询串))，无需密钥。
export function clsSign(params) {
  const query = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto.createHash('md5').update(crypto.createHash('sha1').update(query).digest('hex')).digest('hex');
}

function buildUrl(rn, lastTime) {
  const params = {
    app: APP,
    category: '',
    last_time: lastTime || 0,
    os: 'web',
    refresh_type: 1,
    rn,
    sv: SV,
  };
  return `${API}?${new URLSearchParams({ ...params, sign: clsSign(params) })}`;
}

function ctimeToBj(ctime) {
  const n = Number(ctime);
  if (!Number.isFinite(n) || n <= 0) return toBeijing();
  return toBeijing(new Date(n * 1000));
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function headlineOf(text) {
  const s = String(text || '')
    .replace(/^【[^】]*】\s*/, '')
    .replace(/^(?:财联社|格隆汇|上证报|证券时报|《科创板日报》)[^，,。]{0,40}[，,。]\s*/, '')
    .trim();
  const m = s.match(/^(.{6,80}?)[。；;！!？?]/);
  return (m ? m[1] : s).trim().slice(0, 80);
}

function mapStockList(list) {
  const out = [];
  const seen = new Set();
  for (const s of list || []) {
    const rawId = String(s.StockID || s.stock_id || '').toLowerCase();
    const name = stripHtml(s.name || '');
    let code = null;
    const a = rawId.match(/^(?:sh|sz|bj)?(\d{6})$/);
    if (a) {
      code = a[1];
    } else {
      const hk = rawId.match(/^hk(\d{5})$/);
      if (hk) {
        const candidate = `116.${hk[1]}`;
        if (isGlobalSymbol(candidate)) code = candidate;
      } else {
        const us = rawId.match(/^us[_\-.]?([a-z][a-z0-9._-]*)$/);
        if (us) {
          const ticker = us[1].toUpperCase();
          for (const market of ['105', '106', '107']) {
            const candidate = `${market}.${ticker}`;
            if (isGlobalSymbol(candidate)) {
              code = candidate;
              break;
            }
          }
        }
      }
    }
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push({ code, name: name || globalEntityName(code) || code });
    if (out.length >= 8) break;
  }
  return out;
}

export function mapClsItem(raw) {
  if (!raw || !raw.id) return null;
  if (Number(raw.is_ad) === 1 || Number(raw.is_fad) === 1) return null;
  const content = stripHtml(raw.content || '');
  const brief = stripHtml(raw.brief || '');
  let body = content || brief;
  let title = stripHtml(raw.title || '').trim();
  if (!title) {
    const m = body.match(/^【([^】]{4,80})】/);
    if (m) title = m[1].trim();
  }
  if (!title) title = headlineOf(body);
  if (!title || title.length < 4) return null;
  body = body.replace(new RegExp(`^【\\s*${escapeRe(title)}\\s*】\\s*`), '').trim();
  const subjects = (raw.subjects || []).map((s) => s.subject_name).filter(Boolean);
  return {
    id: `cls:${raw.id}`,
    kind: 'live',
    source: '财联社电报',
    title: title.slice(0, 200),
    body: body.slice(0, 4000),
    url: `https://www.cls.cn/detail/${raw.id}`,
    published_at: ctimeToBj(raw.ctime || raw.modified_time),
    symbols: mapStockList(raw.stock_list),
    extra: {
      level: raw.level || '',
      subjects,
      readingNum: num(raw.reading_num),
      shareurl: raw.shareurl || '',
    },
  };
}

export async function clsTelegraphs({ size = PAGE_SIZE, lastTime = 0 } = {}) {
  const want = clamp(Math.floor(Number(size) || PAGE_SIZE), 1, 200);
  const out = [];
  const seen = new Set();
  let cursor = Number(lastTime) || 0;
  for (let page = 0; page < 4 && out.length < want; page++) {
    const rn = Math.min(PAGE_SIZE, want - out.length);
    const json = await fetchJson(buildUrl(rn, cursor), {
      extraHeaders: { Referer: 'https://www.cls.cn/telegraph', Origin: 'https://www.cls.cn' },
    });
    if (Number(json?.errno) !== 0) {
      throw new Error(`财联社电报接口 ${json?.errno ?? '?'}：${json?.msg || '未知错误'}`);
    }
    const list = json?.data?.roll_data;
    if (!Array.isArray(list) || !list.length) break;
    let added = 0;
    for (const raw of list) {
      const item = mapClsItem(raw);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
      added++;
      if (out.length >= want) break;
    }
    const oldest = list.reduce((min, x) => {
      const t = Number(x.ctime);
      return Number.isFinite(t) && t > 0 ? Math.min(min, t) : min;
    }, Infinity);
    if (!Number.isFinite(oldest) || list.length < rn) break;
    if (cursor && oldest >= cursor) break;
    cursor = oldest;
    if (!added) break;
    await sleep(250);
  }
  return out.slice(0, want);
}
