import { searchRemote } from './sources/eastmoney.js';
import { getSetting, setSetting } from './db.js';

const EXPLICIT_RE = /^(\d{1,3})\.([A-Za-z0-9][A-Za-z0-9.\-]*)$/;

export function isAShareCode(s) {
  return /^\d{6}$/.test(String(s || ''));
}
export function isHKCode(s) {
  return /^\d{5}$/.test(String(s || ''));
}
export function isExplicitSecid(s) {
  return EXPLICIT_RE.test(String(s || ''));
}
export function isSymbolInput(s) {
  const v = String(s || '').trim();
  return isAShareCode(v) || isHKCode(v) || isExplicitSecid(v) || /^[A-Za-z][A-Za-z0-9.\-]{0,9}$/.test(v);
}

export function displayCode(s) {
  const m = String(s || '').match(EXPLICIT_RE);
  return m ? m[2] : String(s || '');
}

export function currencyOfMarket(market) {
  const m = Number(market);
  if (m === 116) return 'HKD';
  if ([105, 106, 107, 153].includes(m)) return 'USD';
  return 'CNY';
}

export function currencyOfSymbol(symbol) {
  const m = String(symbol || '').match(EXPLICIT_RE);
  return m ? currencyOfMarket(m[1]) : 'CNY';
}

export function marketLabel(market) {
  const m = Number(market);
  if (m === 0 || m === 1) return 'A股';
  if (m === 116) return '港股';
  if (m === 105) return '美股·纳斯达克';
  if (m === 106) return '美股·纽交所';
  if (m === 107) return '美股·美交所';
  if (m === 153) return '美股·粉单';
  return '其他市场';
}

export function toSecid(symbol) {
  const s = String(symbol || '').trim();
  if (isAShareCode(s)) return `${/^[569]/.test(s) ? 1 : 0}.${s}`;
  if (isHKCode(s)) return `116.${s}`;
  if (isExplicitSecid(s)) return s;
  return null;
}

/**
 * 统一标的表示：
 * - A 股/ETF：6 位代码
 * - 港股：116.00700
 * - 美股：105.AAPL
 * - 指数：1.000300
 */
export async function resolveSymbol(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (isAShareCode(raw)) {
    const market = /^[569]/.test(raw) ? 1 : 0;
    return { input: raw, canonical: raw, secid: `${market}.${raw}`, display: raw, market };
  }
  if (isHKCode(raw)) {
    return { input: raw, canonical: `116.${raw}`, secid: `116.${raw}`, display: raw, market: 116, name: null };
  }
  if (isExplicitSecid(raw)) {
    const m = raw.match(EXPLICIT_RE);
    return { input: raw, canonical: raw, secid: raw, display: m[2], market: Number(m[1]) };
  }
  if (/^[A-Za-z][A-Za-z0-9.\-]{0,9}$/.test(raw)) {
    const ticker = raw.toUpperCase();
    const key = `symbol:us:${ticker}`;
    const cached = getSetting(key, null);
    if (cached) return { ...cached, input: raw };
    try {
      const rows = await searchRemote(raw, 10);
      const hit =
        rows.find((r) => r.code.toUpperCase() === ticker && /UsStock|HK/i.test(r.classify || '')) ||
        rows.find((r) => /UsStock|HK/i.test(r.classify || ''));
      if (!hit) return null;
      const market = Number(hit.market || String(hit.secid).split('.')[0]);
      const result = {
        input: raw,
        canonical: hit.secid || `${market}.${hit.code}`,
        secid: hit.secid || `${market}.${hit.code}`,
        display: hit.code,
        market,
        name: hit.name,
      };
      setSetting(key, result);
      return result;
    } catch {
      return null;
    }
  }
  return null;
}

export function canonicalizeSearchHit(hit) {
  if (!hit) return null;
  if (['AStock', 'Fund', 'Bond'].includes(hit.classify)) return hit.code;
  if (hit.classify === 'Index') return hit.secid || hit.code;
  return hit.secid || hit.code;
}

export function isAShareSymbol(symbol) {
  return isAShareCode(symbol);
}
