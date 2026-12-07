import { db } from './db.js';
import { kline, quoteMany } from './sources/eastmoney.js';
import { displayCode, resolveSymbol } from './symbols.js';
import { isMainlandMarketOpen, safeJson, toBeijing } from './utils.js';

function ageSec(ts) {
  if (!ts) return Infinity;
  return (Date.now() - Date.parse(ts.replace(' ', 'T') + '+08:00')) / 1000;
}

export async function getQuotes(codes, { maxAgeSec } = {}) {
  const unique = [...new Set(codes.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const resolved = (await Promise.all(unique.map((c) => resolveSymbol(c).catch(() => null)))).filter(Boolean);
  if (!resolved.length) return new Map();
  const ttl = maxAgeSec ?? (isMainlandMarketOpen() ? 15 : 600);
  const result = new Map();
  const missing = [];
  const stmt = db.prepare('SELECT code, json, updated_at FROM quotes WHERE code = ?');
  for (const info of resolved) {
    const row = stmt.get(info.canonical);
    if (row && ageSec(row.updated_at) < ttl) {
      const parsed = safeJson(row.json, {});
      const q = { ...parsed, symbol: info.canonical, displayCode: displayCode(info.canonical), currency: parsed.currency || 'CNY', cached: true };
      result.set(info.canonical, q);
      result.set(info.input, q);
    } else {
      if (row) {
        const parsed = safeJson(row.json, {});
        const q = { ...parsed, symbol: info.canonical, displayCode: displayCode(info.canonical), currency: parsed.currency || 'CNY', stale: true };
        result.set(info.canonical, q);
        result.set(info.input, q);
      }
      missing.push(info);
    }
  }
  if (missing.length) {
    try {
      const fresh = await quoteMany(missing.map((m) => ({ secid: m.secid })));
      const up = db.prepare('INSERT INTO quotes(code, json, updated_at) VALUES(?, ?, ?) ON CONFLICT(code) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at');
      const now = toBeijing();
      const byMarketCode = new Map();
      for (const info of missing) byMarketCode.set(`${info.market}:${info.display}`, info);
      for (const q of fresh) {
        const info = byMarketCode.get(`${q.market}:${q.code}`) || missing.find((m) => m.display === q.code && m.market === q.market);
        if (!info) continue;
        const enriched = { ...q, symbol: info.canonical, displayCode: info.display, currency: q.currency || 'CNY' };
        up.run(info.canonical, JSON.stringify(enriched), now);
        result.set(info.canonical, { ...enriched, cached: false });
        result.set(info.input, { ...enriched, cached: false });
      }
    } catch {
      // 网络失败时保留过期缓存
    }
  }
  // 同一 canonical 的多个输入别名都能取到
  for (const info of resolved) {
    const q = result.get(info.canonical);
    if (q) {
      result.set(info.input, q);
      result.set(info.canonical, q);
    }
  }
  return result;
}

export async function getQuote(code, opts) {
  const map = await getQuotes([code], opts);
  return map.get(String(code)) || map.get((await resolveSymbol(code))?.canonical) || null;
}

export async function getKlineCached(code, { period = 101, adjust = 1, limit = 250 } = {}, { maxAgeSec } = {}) {
  const info = await resolveSymbol(code);
  if (!info) return { data: [], cached: false, updatedAt: null };
  const key = `${info.canonical}:${period}:${adjust}:${limit}`;
  const ttl = maxAgeSec ?? (isMainlandMarketOpen() ? 180 : 6 * 3600);
  const row = db.prepare('SELECT json, updated_at FROM klines WHERE key = ?').get(key);
  if (row && ageSec(row.updated_at) < ttl) {
    return { data: safeJson(row.json, []), cached: true, updatedAt: row.updated_at, symbol: info.canonical };
  }
  try {
    const data = await kline({ secid: info.secid }, { period, adjust, limit });
    if (data.length) {
      const now = toBeijing();
      db.prepare('INSERT INTO klines(key, json, updated_at) VALUES(?, ?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at').run(
        key,
        JSON.stringify(data),
        now,
      );
      return { data, cached: false, updatedAt: now, symbol: info.canonical };
    }
  } catch {
    // 忽略，回退缓存
  }
  return { data: row ? safeJson(row.json, []) : [], cached: true, updatedAt: row?.updated_at || null, symbol: info.canonical };
}

export function getPositionsCodes() {
  const rows = db
    .prepare(`SELECT code, SUM(CASE side WHEN 'buy' THEN qty ELSE -qty END) AS qty FROM trades GROUP BY code HAVING qty > 0.0000001`)
    .all();
  return rows.map((r) => r.code);
}

export function getWatchCodes() {
  return db.prepare('SELECT code FROM watchlist').all().map((r) => r.code);
}
