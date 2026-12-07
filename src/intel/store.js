import { db } from '../db.js';
import { bjDate, hoursAgoBj, safeJson } from '../utils.js';

function mapRow(r) {
  return {
    id: r.id,
    kind: r.kind,
    source: r.source,
    title: r.title,
    body: r.body,
    url: r.url,
    publishedAt: r.published_at,
    fetchedAt: r.fetched_at,
    symbols: safeJson(r.symbols, []),
    sectors: safeJson(r.sectors, []),
    tags: safeJson(r.tags, []),
    sentiment: r.sentiment,
    importance: r.importance,
    extra: safeJson(r.extra, {}),
  };
}

export function queryIntel({
  limit = 50,
  kind = null,
  symbol = null,
  q = null,
  minImportance = 0,
  sinceDays = null,
  sector = null,
} = {}) {
  const where = ['1=1'];
  const params = [];
  if (kind) {
    where.push('kind = ?');
    params.push(kind);
  }
  if (symbol) {
    where.push('symbols LIKE ?');
    params.push(`%"code":"${String(symbol)}"%`);
  }
  if (sector) {
    where.push('sectors LIKE ?');
    params.push(`%${sector}%`);
  }
  if (q) {
    where.push('(title LIKE ? OR body LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  if (minImportance > 0) {
    where.push('importance >= ?');
    params.push(minImportance);
  }
  if (sinceDays) {
    where.push('published_at >= ?');
    params.push(hoursAgoBj(sinceDays * 24).slice(0, 10));
  }
  const rows = db
    .prepare(`SELECT * FROM intel WHERE ${where.join(' AND ')} ORDER BY published_at DESC LIMIT ?`)
    .all(...params, Math.max(limit * 4, 120));
  const now = Date.now();
  return rows
    .map(mapRow)
    .map((r) => {
      const ageH = Math.max(0, (now - Date.parse(r.publishedAt.replace(' ', 'T') + '+08:00')) / 3600000);
      const recency = 1 / (1 + ageH / 36);
      return { ...r, rank: r.importance * 0.74 + recency * 0.26 };
    })
    .sort((a, b) => b.rank - a.rank || (a.publishedAt < b.publishedAt ? 1 : -1))
    .slice(0, limit);
}

export function intelForSymbol(code, days = 30, limit = 30) {
  return queryIntel({ symbol: code, sinceDays: days, limit });
}

export function intelSummary(code, days = 7) {
  const rows = intelForSymbol(code, days, 200);
  if (!rows.length) {
    return { count: 0, sentiment: 0, importance: 0, positive: 0, negative: 0, top: [], sectors: [] };
  }
  const sentiment = rows.reduce((a, r) => a + r.sentiment * Math.max(0.35, r.importance), 0) / rows.length;
  const importance = rows.reduce((a, r) => a + r.importance, 0) / rows.length;
  const sectorCount = new Map();
  for (const r of rows) for (const s of r.sectors) sectorCount.set(s, (sectorCount.get(s) || 0) + 1);
  return {
    count: rows.length,
    sentiment,
    importance,
    positive: rows.filter((r) => r.sentiment >= 0.25).length,
    negative: rows.filter((r) => r.sentiment <= -0.25).length,
    top: rows.slice(0, 6),
    sectors: [...sectorCount.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
  };
}

export function marketDigest({ hours = 24, limit = 40 } = {}) {
  const since = hoursAgoBj(hours);
  const rows = db
    .prepare('SELECT * FROM intel WHERE published_at >= ? ORDER BY importance DESC, published_at DESC LIMIT 500')
    .all(since)
    .map(mapRow);
  const weight = (r) => r.importance;
  const totalW = rows.reduce((a, r) => a + weight(r), 0) || 1;
  const sentiment = rows.reduce((a, r) => a + r.sentiment * weight(r), 0) / totalW;
  const tagCount = new Map();
  const sectorCount = new Map();
  for (const r of rows) {
    for (const t of r.tags) tagCount.set(t, (tagCount.get(t) || 0) + 1);
    for (const s of r.sectors) sectorCount.set(s, (sectorCount.get(s) || 0) + 1);
  }
  const top = [...rows].sort((a, b) => b.importance - a.importance).slice(0, limit);
  return {
    hours,
    count: rows.length,
    sentiment,
    top,
    tags: [...tagCount.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    sectors: [...sectorCount.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    latestAt: rows[0]?.publishedAt || null,
  };
}

export function intelTimeline(code, days = 30) {
  const rows = intelForSymbol(code, days, 400);
  const byDate = new Map();
  for (const r of rows) {
    const d = r.publishedAt.slice(0, 10);
    if (!byDate.has(d)) byDate.set(d, { date: d, items: [], sentiment: 0, importance: 0 });
    const bucket = byDate.get(d);
    bucket.items.push({ id: r.id, title: r.title, kind: r.kind, sentiment: r.sentiment, importance: r.importance, url: r.url, publishedAt: r.publishedAt });
    bucket.sentiment += r.sentiment;
    bucket.importance = Math.max(bucket.importance, r.importance);
  }
  return [...byDate.values()]
    .map((b) => ({ ...b, sentiment: b.sentiment / Math.max(1, b.items.length) }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

export function intelStats() {
  const total = db.prepare('SELECT COUNT(*) AS c FROM intel').get().c;
  const today = db.prepare('SELECT COUNT(*) AS c FROM intel WHERE substr(published_at, 1, 10) = ?').get(bjDate()).c;
  const high = db
    .prepare('SELECT COUNT(*) AS c FROM intel WHERE importance >= 0.65 AND published_at >= ?')
    .get(hoursAgoBj(24)).c;
  return { total, today, high24h: high };
}

export function pruneIntel(days = 180) {
  const cutoff = hoursAgoBj(days * 24);
  const r = db.prepare('DELETE FROM intel WHERE published_at < ?').run(cutoff);
  return Number(r.changes || 0);
}

export function sentimentLabel(v) {
  if (v >= 0.25) return '偏多';
  if (v <= -0.25) return '偏空';
  return '中性';
}
