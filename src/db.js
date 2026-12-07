import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { toBeijing } from './utils.js';

fs.mkdirSync(config.dataDir, { recursive: true });
const dbPath = path.join(config.dataDir, 'finance.db');

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');

db.exec(`
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS securities (
  code TEXT PRIMARY KEY,
  market INTEGER,
  name TEXT NOT NULL,
  pinyin TEXT,
  industry TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_securities_name ON securities(name);
CREATE TABLE IF NOT EXISTS quotes (
  code TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS klines (
  key TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS intel (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  source TEXT,
  title TEXT NOT NULL,
  body TEXT,
  url TEXT,
  published_at TEXT,
  fetched_at TEXT,
  symbols TEXT,
  sectors TEXT,
  tags TEXT,
  sentiment REAL DEFAULT 0,
  importance REAL DEFAULT 0,
  dedupe_key TEXT,
  extra TEXT
);
CREATE INDEX IF NOT EXISTS idx_intel_pub ON intel(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_intel_importance ON intel(importance DESC);
CREATE INDEX IF NOT EXISTS idx_intel_dedupe ON intel(dedupe_key);
CREATE TABLE IF NOT EXISTS watchlist (
  code TEXT PRIMARY KEY,
  name TEXT,
  note TEXT,
  added_at TEXT
);
CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  name TEXT,
  side TEXT NOT NULL CHECK (side IN ('buy','sell')),
  price REAL NOT NULL,
  qty REAL NOT NULL,
  fee REAL DEFAULT 0,
  trade_date TEXT NOT NULL,
  note TEXT,
  created_at TEXT,
  portfolio_id INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_trades_code ON trades(code);
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  name TEXT,
  type TEXT NOT NULL,
  threshold REAL NOT NULL,
  note TEXT,
  active INTEGER DEFAULT 1,
  last_value REAL,
  triggered_at TEXT,
  triggered_value REAL,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS briefs (
  date TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS filing_docs (
  intel_id TEXT PRIMARY KEY,
  source TEXT,
  form TEXT,
  url TEXT,
  status TEXT NOT NULL,
  parser_version TEXT,
  fetched_at TEXT,
  json TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_filing_status ON filing_docs(status, fetched_at DESC);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT,
  last_used_at TEXT,
  failures INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT,
  action TEXT NOT NULL,
  target TEXT,
  payload TEXT,
  result TEXT,
  ok INTEGER,
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
CREATE TABLE IF NOT EXISTS portfolios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  base_currency TEXT NOT NULL DEFAULT 'CNY',
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS cash_flows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  portfolio_id INTEGER NOT NULL DEFAULT 1,
  date TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'CNY',
  amount REAL NOT NULL,
  note TEXT,
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_cash_flows_portfolio ON cash_flows(portfolio_id, date);
CREATE TABLE IF NOT EXISTS allocation_targets (
  portfolio_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  target_weight REAL NOT NULL,
  updated_at TEXT,
  PRIMARY KEY(portfolio_id, code)
);
CREATE TABLE IF NOT EXISTS fx_history (
  pair TEXT NOT NULL,
  date TEXT NOT NULL,
  rate REAL NOT NULL,
  source TEXT,
  updated_at TEXT,
  PRIMARY KEY(pair, date)
);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT,
  started_at TEXT,
  finished_at TEXT,
  ok INTEGER,
  inserted INTEGER,
  message TEXT
);
`);

const tradeColumns = db.prepare('PRAGMA table_info(trades)').all();
if (!tradeColumns.some((c) => c.name === 'portfolio_id')) {
  db.exec('ALTER TABLE trades ADD COLUMN portfolio_id INTEGER DEFAULT 1');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_trades_portfolio ON trades(portfolio_id, trade_date);');
db.prepare("INSERT OR IGNORE INTO portfolios(id, name, base_currency, created_at) VALUES(1, '默认组合', 'CNY', ?)").run(toBeijing());

export function getSetting(key, def = null) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  if (!row) return def;
  try {
    return JSON.parse(row.value);
  } catch {
    return def;
  }
}

export function setSetting(key, value) {
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    JSON.stringify(value),
  );
}

export function upsertSecurities(list, updatedAt = toBeijing()) {
  const stmt = db.prepare(`
    INSERT INTO securities(code, market, name, pinyin, industry, updated_at)
    VALUES(?, ?, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET
      market = excluded.market,
      name = excluded.name,
      pinyin = COALESCE(excluded.pinyin, securities.pinyin),
      industry = COALESCE(excluded.industry, securities.industry),
      updated_at = excluded.updated_at
  `);
  db.exec('BEGIN');
  try {
    for (const s of list) {
      stmt.run(String(s.code), s.market ?? null, s.name, s.pinyin || null, s.industry || null, updatedAt);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function allSecurities() {
  return db.prepare('SELECT code, market, name, pinyin, industry FROM securities').all();
}

export function findSecurityByCode(code) {
  return db.prepare('SELECT code, market, name, pinyin, industry FROM securities WHERE code = ?').get(String(code)) || null;
}

export function searchSecuritiesLocal(q, limit = 20) {
  const key = `%${String(q).trim()}%`;
  return db
    .prepare(
      `SELECT code, market, name, pinyin, industry FROM securities
       WHERE code LIKE ? OR name LIKE ? OR pinyin LIKE ?
       ORDER BY CASE WHEN code = ? THEN 0 WHEN name = ? THEN 1 ELSE 2 END, code
       LIMIT ?`,
    )
    .all(key, key, `%${String(q).trim().toUpperCase()}%`, String(q).trim(), String(q).trim(), limit);
}

export function seedWatchlistIfEmpty() {
  if (getSetting('seededWatchlist', false)) return false;
  setSetting('seededWatchlist', true);
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM watchlist').get();
  if (c > 0) return false;
  const seeds = [
    ['510300', '沪深300ETF', '示例自选'],
    ['588000', '科创50ETF', '示例自选'],
    ['600519', '贵州茅台', '示例自选'],
    ['300750', '宁德时代', '示例自选'],
    ['002594', '比亚迪', '示例自选'],
  ];
  const stmt = db.prepare('INSERT OR IGNORE INTO watchlist(code, name, note, added_at) VALUES(?, ?, ?, ?)');
  for (const [code, name, note] of seeds) stmt.run(code, name, note, toBeijing());
  return true;
}

export function insertIntel(items) {
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO intel(id, kind, source, title, body, url, published_at, fetched_at, symbols, sectors, tags, sentiment, importance, dedupe_key, extra)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let inserted = 0;
  db.exec('BEGIN');
  try {
    for (const it of items) {
      const r = stmt.run(
        it.id,
        it.kind,
        it.source || '',
        it.title,
        it.body || '',
        it.url || '',
        it.published_at,
        it.fetched_at,
        JSON.stringify(it.symbols || []),
        JSON.stringify(it.sectors || []),
        JSON.stringify(it.tags || []),
        it.sentiment ?? 0,
        it.importance ?? 0,
        it.dedupe_key || '',
        JSON.stringify(it.extra || {}),
      );
      inserted += Number(r.changes || 0);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return inserted;
}

export function logRun(kind, startedAt, ok, inserted, message = '') {
  db.prepare('INSERT INTO runs(kind, started_at, finished_at, ok, inserted, message) VALUES(?, ?, ?, ?, ?, ?)').run(
    kind,
    startedAt,
    toBeijing(),
    ok ? 1 : 0,
    inserted,
    String(message).slice(0, 500),
  );
}

export function recentRuns(limit = 10) {
  return db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT ?').all(limit);
}
