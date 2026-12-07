import { db, getSetting, logRun, setSetting } from '../db.js';
import { getPositionsCodes, getWatchCodes } from '../services.js';
import { TAGGER_VERSION, refreshTaggerIndex, tagIntel } from './tagger.js';
import { safeJson, toBeijing } from '../utils.js';

const VERSION_KEY = 'intel:taggerVersion';
const RETAGGED_AT_KEY = 'intel:taggerRetaggedAt';

export function retagIntel({ force = false } = {}) {
  if (!force && getSetting(VERSION_KEY, '') === TAGGER_VERSION) {
    return { skipped: true, version: TAGGER_VERSION, updated: 0 };
  }
  const started = toBeijing();
  try {
    refreshTaggerIndex();
    const ctx = {
      watchCodes: new Set(getWatchCodes()),
      holdingCodes: new Set(getPositionsCodes()),
    };
    const rows = db
      .prepare('SELECT id, kind, source, title, body, url, published_at, fetched_at, symbols, sectors, tags, extra FROM intel')
      .all();
    const stmt = db.prepare('UPDATE intel SET symbols = ?, sectors = ?, tags = ?, sentiment = ?, importance = ? WHERE id = ?');
    let updated = 0;
    db.exec('BEGIN');
    try {
      for (const r of rows) {
        const item = {
          id: r.id,
          kind: r.kind,
          source: r.source,
          title: r.title,
          body: r.body,
          url: r.url,
          published_at: r.published_at,
          fetched_at: r.fetched_at,
          symbols: safeJson(r.symbols, []),
          sectors: safeJson(r.sectors, []),
          tags: safeJson(r.tags, []),
          extra: safeJson(r.extra, {}),
        };
        const t = tagIntel(item, ctx);
        stmt.run(JSON.stringify(t.symbols), JSON.stringify(t.sectors), JSON.stringify(t.tags), t.sentiment, t.importance, r.id);
        updated++;
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    setSetting(VERSION_KEY, TAGGER_VERSION);
    setSetting(RETAGGED_AT_KEY, started);
    logRun('retag', started, true, updated, `tagger ${TAGGER_VERSION}`);
    return { skipped: false, version: TAGGER_VERSION, updated, total: rows.length };
  } catch (err) {
    logRun('retag', started, false, 0, err.message);
    throw err;
  }
}
