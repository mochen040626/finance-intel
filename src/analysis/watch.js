import { db } from '../db.js';
import { getKlineCached, getQuotes } from '../services.js';
import { currencyOfSymbol, displayCode } from '../symbols.js';
import { technicalSignal } from './signal.js';
import { intelSummary } from '../intel/store.js';
import { mapLimit, toBeijing } from '../utils.js';

export function listWatchlist() {
  return db.prepare('SELECT * FROM watchlist ORDER BY added_at ASC').all();
}

export function addWatch(code, name, note = '') {
  db.prepare('INSERT INTO watchlist(code, name, note, added_at) VALUES(?, ?, ?, ?) ON CONFLICT(code) DO UPDATE SET name = COALESCE(NULLIF(excluded.name, \'\'), watchlist.name), note = COALESCE(NULLIF(excluded.note, \'\'), watchlist.note)').run(
    String(code),
    name || '',
    note,
    toBeijing(),
  );
  return db.prepare('SELECT * FROM watchlist WHERE code = ?').get(String(code));
}

export function removeWatch(code) {
  return Number(db.prepare('DELETE FROM watchlist WHERE code = ?').run(String(code)).changes || 0);
}

export async function watchlistWithSignals({ withSignal = true, concurrency = 3 } = {}) {
  const rows = listWatchlist();
  if (!rows.length) return [];
  const quotes = await getQuotes(rows.map((r) => r.code));
  if (!withSignal) {
    return rows.map((r) => {
      const q = quotes.get(r.code) || {};
      return {
        code: r.code,
        displayCode: q.displayCode || displayCode(r.code),
        currency: q.currency || currencyOfSymbol(r.code),
        name: q.name || r.name,
        note: r.note,
        price: q.price ?? null,
        changePct: q.changePct ?? null,
        amount: q.amount ?? null,
        industry: q.industry ?? null,
        addedAt: r.added_at,
        quoteAvailable: Boolean(q.price),
      };
    });
  }
  return mapLimit(rows, concurrency, async (r) => {
    const q = quotes.get(r.code) || {};
    let signal = null;
    let intel = null;
    try {
      const { data } = await getKlineCached(r.code, { limit: 160 });
      signal = technicalSignal(data, q);
    } catch {
      signal = { available: false, score: 50, label: '数据不足', signals: [] };
    }
    try {
      intel = intelSummary(r.code, 7);
    } catch {
      intel = { count: 0, sentiment: 0 };
    }
    return {
      code: r.code,
      displayCode: q.displayCode || displayCode(r.code),
      currency: q.currency || currencyOfSymbol(r.code),
      name: q.name || r.name,
      note: r.note,
      addedAt: r.added_at,
      price: q.price ?? null,
      changePct: q.changePct ?? null,
      amount: q.amount ?? null,
      turnover: q.turnover ?? null,
      industry: q.industry ?? null,
      quoteAvailable: Boolean(q.price),
      signal,
      intel,
    };
  });
}
