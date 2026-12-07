export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const round = (v, digits = 2) => {
  if (!Number.isFinite(v)) return null;
  const p = 10 ** digits;
  return Math.round(v * p) / p;
};

export function num(v, def = null) {
  if (v === null || v === undefined || v === '' || v === '-') return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

export function stripHtml(s = '') {
  return String(s)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function safeJson(s, def) {
  if (s === null || s === undefined || s === '') return def;
  try {
    return JSON.parse(s);
  } catch {
    return def;
  }
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      try {
        out[i] = await fn(items[i], i);
      } catch (err) {
        out[i] = { error: err.message };
      }
    }
  });
  await Promise.all(workers);
  return out;
}

const BJ_OFFSET = 8 * 60 * 60 * 1000;

export function toBeijing(date = new Date()) {
  const d = new Date(new Date(date).getTime() + BJ_OFFSET);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

export function bjDate(date = new Date()) {
  return toBeijing(date).slice(0, 10);
}

// 将东财/新浪返回的北京时间字符串规范化
export function normalizeTime(s, fallback = new Date()) {
  if (!s) return toBeijing(fallback);
  const str = String(s).trim().replace('T', ' ').replace('Z', '');
  const m = str.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ ]?(\d{1,2})?:?(\d{1,2})?:?(\d{1,2})?/);
  if (!m) return toBeijing(fallback);
  const [, y, mo, d, h = '0', mi = '0', se = '0'] = m;
  const p = (n) => String(n).padStart(2, '0');
  return `${y}-${p(mo)}-${p(d)} ${p(h)}:${p(mi)}:${p(se)}`;
}

export function daysAgoBj(days) {
  return toBeijing(new Date(Date.now() - days * 86400000)).slice(0, 10);
}

export function hoursAgoBj(hours) {
  return toBeijing(new Date(Date.now() - hours * 3600000));
}

export function isMainlandMarketOpen(date = new Date()) {
  const bj = new Date(date.getTime() + BJ_OFFSET);
  const day = bj.getUTCDay();
  if (day === 0 || day === 6) return false;
  const minutes = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  return (minutes >= 9 * 60 + 15 && minutes <= 11 * 60 + 30) || (minutes >= 13 * 60 && minutes <= 15 * 60 + 5);
}

export function fmtPct(v) {
  if (!Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
}

export function uniqBy(arr, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const k = keyFn(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}
