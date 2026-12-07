import { announcements, fullStockList, marketNews, reports } from '../sources/eastmoney.js';
import { allStocksSina, liveFeed } from '../sources/sina.js';
import { thsNews } from '../sources/tonghuashun.js';
import { clsTelegraphs } from '../sources/cls.js';
import { collectFilings } from './filings.js';
import { db, getSetting, insertIntel, logRun, setSetting, upsertSecurities } from '../db.js';
import { refreshTaggerIndex, tagIntel, taggerStats } from '../intel/tagger.js';
import { retagIntel } from '../intel/retag.js';
import { pruneIntel } from '../intel/store.js';
import { getPositionsCodes, getWatchCodes } from '../services.js';
import { refreshMarketState } from '../analysis/market.js';
import { daysAgoBj, toBeijing } from '../utils.js';

export async function ensureSecurities(force = false) {
  const last = getSetting('securities:updatedAt', 0);
  const lastFailure = Number(getSetting('securities:lastFailure', 0) || 0);
  const count = db.prepare('SELECT COUNT(*) AS c FROM securities').get().c;
  const age = Date.now() - Number(last || 0);
  if (!force && count > 1000 && age < 24 * 3600 * 1000) {
    if (taggerStats().names === 0) refreshTaggerIndex();
    return { count, refreshed: false };
  }
  if (!force && count > 0 && Date.now() - lastFailure < 6 * 3600 * 1000) {
    return { count, refreshed: false, error: '上次刷新失败，6 小时内保留旧主数据' };
  }
  let list = [];
  let source = 'eastmoney';
  try {
    list = await fullStockList();
  } catch (err) {
    setSetting('securities:lastFailure', Date.now());
    if (count > 1000) {
      return { count, refreshed: false, error: `东财列表不可用，保留旧主数据：${err.message}` };
    }
  }
  if (!list.length) {
    source = 'sina';
    try {
      list = await allStocksSina();
    } catch (err) {
      setSetting('securities:lastFailure', Date.now());
      if (count > 0) return { count, refreshed: false, error: `股票列表刷新失败，保留旧主数据：${err.message}` };
      throw err;
    }
  }
  if (!list.length) {
    setSetting('securities:lastFailure', Date.now());
    if (count > 0) return { count, refreshed: false, error: '股票列表为空，保留旧主数据' };
    throw new Error('股票列表为空');
  }
  upsertSecurities(list);
  setSetting('securities:updatedAt', Date.now());
  setSetting('securities:lastFailure', 0);
  refreshTaggerIndex();
  return { count: list.length, refreshed: true, source };
}

function buildContext() {
  return {
    watchCodes: new Set(getWatchCodes()),
    holdingCodes: new Set(getPositionsCodes()),
  };
}

function existingDedupeKeys(days = 3) {
  const rows = db
    .prepare('SELECT dedupe_key FROM intel WHERE published_at >= ? AND dedupe_key != \'\'')
    .all(daysAgoBj(days));
  return new Set(rows.map((r) => r.dedupe_key));
}

let collecting = false;
const FILINGS_INTERVAL_MS = 6 * 3600 * 1000;

export async function collectIntel({ reason = 'manual', forceFilings = false } = {}) {
  if (collecting) return { skipped: true, reason: '上一个采集任务仍在运行' };
  collecting = true;
  const started = toBeijing();
  const errors = [];
  let inserted = 0;
  let fetched = 0;
  let filingsStats = null;
  try {
    try {
      await ensureSecurities();
    } catch (err) {
      errors.push(`证券主数据：${err.message}`);
    }
    const ctx = buildContext();
    const focusCodes = [...new Set([...ctx.watchCodes, ...ctx.holdingCodes])].slice(0, 20);
    const filingsDue = forceFilings || Date.now() - Number(getSetting('filings:lastAt', 0) || 0) >= FILINGS_INTERVAL_MS;
    const tasks = [
      clsTelegraphs({ size: 50 }).then(
        (list) => ({ source: 'cls-live', list }),
        (err) => {
          throw new Error(`财联社电报：${err.message}`);
        },
      ),
      marketNews(60).then((list) => ({ source: 'eastmoney-news', list })),
      liveFeed({ size: 50 }).then((list) => ({ source: 'sina-live-1', list })),
      liveFeed({ page: 2, size: 50 }).then((list) => ({ source: 'sina-live-2', list })),
      thsNews({ size: 40 }).then((list) => ({ source: 'ths-live', list })),
      reports({ limit: 20 }).then((list) => ({ source: 'reports', list })),
      announcements({ limit: 40 }).then((list) => ({ source: 'ann-market', list })),
      ...focusCodes.map((code) =>
        announcements({ code, limit: 5 }).then((list) => ({ source: `ann-${code}`, list })),
      ),
    ];
    if (filingsDue) {
      tasks.push(
        collectFilings({ limitPerCompany: 5 }).then(
          (r) => ({ source: 'global-filings', list: r.items, errors: r.errors, stats: r.stats }),
          (err) => {
            throw new Error(`港美股公告：${err.message}`);
          },
        ),
      );
    }
    const results = await Promise.allSettled(tasks);
    const raw = [];
    for (const r of results) {
      if (r.status === 'fulfilled') {
        raw.push(...r.value.list);
        fetched += r.value.list.length;
        if (r.value.errors?.length) errors.push(...r.value.errors);
        if (r.value.stats) filingsStats = r.value.stats;
      } else {
        errors.push(r.reason.message);
      }
    }
    const seenKeys = existingDedupeKeys(3);
    const tagged = [];
    const batchKeys = new Set();
    const fetchedAt = toBeijing();
    for (const item of raw) {
      if (!item.title || item.title.length < 4) continue;
      const t = tagIntel(item, ctx);
      if (!t.id) continue;
      t.fetched_at = fetchedAt;
      if (t.dedupe_key && (seenKeys.has(t.dedupe_key) || batchKeys.has(t.dedupe_key))) continue;
      if (t.dedupe_key) batchKeys.add(t.dedupe_key);
      tagged.push(t);
    }
    tagged.sort((a, b) => (a.published_at < b.published_at ? 1 : -1));
    inserted = insertIntel(tagged.slice(0, 1000));
    try {
      pruneIntel(180);
    } catch {
      // 清理失败不影响主流程
    }
    if (filingsDue) setSetting('filings:lastAt', Date.now());
    logRun('collect', started, errors.length === 0, inserted, errors.join(' | ').slice(0, 480) || `${reason}`);
    return { ok: true, fetched, tagged: tagged.length, inserted, errors, filings: filingsStats, reason };
  } catch (err) {
    logRun('collect', started, false, inserted, err.message);
    return { ok: false, error: err.message, errors, reason };
  } finally {
    collecting = false;
  }
}

let marketRunning = false;

export async function collectMarket({ force = false } = {}) {
  if (marketRunning) return { skipped: true };
  marketRunning = true;
  const started = toBeijing();
  try {
    const state = await refreshMarketState();
    logRun('market', started, !state.errors?.length, 0, (state.errors || []).join(' | ').slice(0, 480));
    return { ok: true, state };
  } catch (err) {
    logRun('market', started, false, 0, err.message);
    return { ok: false, error: err.message };
  } finally {
    marketRunning = false;
  }
}

export async function bootstrap() {
  const result = { securities: null, retag: null, intel: null, market: null };
  try {
    result.securities = await ensureSecurities();
  } catch (err) {
    result.securities = { error: err.message };
  }
  try {
    result.retag = retagIntel();
  } catch (err) {
    result.retag = { error: err.message };
  }
  result.intel = await collectIntel({ reason: 'bootstrap' });
  result.market = await collectMarket();
  return result;
}

export function collectorHealth() {
  const last = db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 10').all();
  return {
    tagger: { ...taggerStats(), retaggedAt: getSetting('intel:taggerRetaggedAt', null) },
    securities: db.prepare('SELECT COUNT(*) AS c FROM securities').get().c,
    intel: db.prepare('SELECT COUNT(*) AS c FROM intel').get().c,
    runs: last,
  };
}
