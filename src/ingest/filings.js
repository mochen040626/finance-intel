import { getSetting, setSetting } from '../db.js';
import { globalEntityList } from '../intel/global.js';
import { SEC_CIK_FALLBACK, fetchSecTickerMap, secFilings } from '../sources/sec.js';
import { hkexFilings, hkexStockId } from '../sources/hkex.js';
import { sleep } from '../utils.js';

const SEC_MAP_KEY = 'filings:secTickerMap';
const HK_MAP_KEY = 'filings:hkexStockIds';
const SEC_MAP_TTL = 24 * 3600 * 1000;
const HK_MAP_TTL = 7 * 24 * 3600 * 1000;

function codeOf(symbol) {
  return String(typeof symbol === 'string' ? symbol : symbol?.code || '');
}

function usTicker(symbol) {
  const m = codeOf(symbol).match(/^(?:105|106|107)\.(.+)$/);
  return m ? m[1].toUpperCase() : null;
}

function hkCode(symbol) {
  const m = codeOf(symbol).match(/^116\.(\d{5})$/);
  return m ? m[1] : null;
}

async function secMap() {
  const entities = globalEntityList();
  const wanted = new Set();
  for (const entity of entities) {
    for (const symbol of entity.symbols) {
      const ticker = usTicker(symbol);
      if (ticker) wanted.add(ticker);
    }
  }
  const cached = getSetting(SEC_MAP_KEY, null);
  const map = new Map(Object.entries(cached?.map || {}));
  for (const ticker of wanted) {
    if (!map.has(ticker) && SEC_CIK_FALLBACK[ticker]) map.set(ticker, SEC_CIK_FALLBACK[ticker]);
  }
  let warning = null;
  const stale = !cached?.at || Date.now() - Number(cached.at) > SEC_MAP_TTL;
  const missing = [...wanted].some((ticker) => !map.has(ticker));
  if (wanted.size && (stale || missing)) {
    try {
      const full = await fetchSecTickerMap();
      for (const ticker of wanted) {
        const hit = full.get(ticker);
        if (hit) map.set(ticker, hit);
      }
      setSetting(SEC_MAP_KEY, { at: Date.now(), map: Object.fromEntries(map) });
    } catch (err) {
      if (missing) {
        warning = `SEC 代码表：${err.message}`;
      } else {
        setSetting(SEC_MAP_KEY, { at: Date.now(), map: Object.fromEntries(map) });
      }
    }
  }
  return { map, warning };
}

export async function collectFilings({ limitPerCompany = 5 } = {}) {
  const limit = Math.min(20, Math.max(1, Number(limitPerCompany) || 5));
  const entities = globalEntityList();
  const items = [];
  const errors = [];
  const seen = new Set();
  const push = (list) => {
    for (const item of list) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
  };

  const { map, warning } = await secMap();
  if (warning) errors.push(warning);
  const secTargets = new Map();
  for (const entity of entities) {
    for (const symbol of entity.symbols) {
      const ticker = usTicker(symbol);
      if (!ticker) continue;
      const hit = map.get(ticker);
      if (!hit) continue;
      const key = String(hit.cik);
      if (!secTargets.has(key)) {
        secTargets.set(key, { cik: hit.cik, ticker, name: entity.name, symbols: entity.symbols });
      }
      break;
    }
  }
  let secItems = 0;
  for (const target of secTargets.values()) {
    try {
      const list = await secFilings({ ...target, limit });
      push(list);
      secItems += list.length;
    } catch (err) {
      errors.push(`SEC ${target.name}：${err.message}`);
    }
    await sleep(120);
  }

  const hkCached = getSetting(HK_MAP_KEY, null);
  const hkMap = new Map(Object.entries(hkCached?.map || {}));
  const hkTargets = [];
  for (const entity of entities) {
    const symbol = entity.symbols.find((s) => hkCode(s));
    if (!symbol) continue;
    const code = hkCode(symbol);
    let hit = hkMap.get(code);
    if (!hit || Date.now() - Number(hit.at || 0) > HK_MAP_TTL) {
      try {
        const info = await hkexStockId(code);
        if (info) {
          hit = { stockId: info.stockId, name: info.name, at: Date.now() };
          hkMap.set(code, hit);
        }
      } catch (err) {
        errors.push(`港交所代码 ${code}：${err.message}`);
      }
      await sleep(150);
    }
    if (hit?.stockId) hkTargets.push({ ...hit, code, name: entity.name, symbols: entity.symbols });
  }
  if (hkMap.size) setSetting(HK_MAP_KEY, { map: Object.fromEntries(hkMap) });

  let hkItems = 0;
  for (const target of hkTargets) {
    try {
      const list = await hkexFilings({
        stockId: target.stockId,
        name: target.name,
        symbols: target.symbols,
        limit,
      });
      push(list);
      hkItems += list.length;
    } catch (err) {
      errors.push(`港交所 ${target.name}：${err.message}`);
    }
    await sleep(200);
  }

  return {
    items,
    errors,
    stats: {
      secTargets: secTargets.size,
      hkTargets: hkTargets.length,
      secItems,
      hkItems,
    },
  };
}
