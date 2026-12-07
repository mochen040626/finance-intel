import { getSetting, setSetting } from '../db.js';
import { getQuotes } from '../services.js';

const TTL_MS = 60 * 60 * 1000;
let cache = null;

export async function getFxRates() {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;
  const saved = getSetting('fx:rates', null);
  if (saved && Date.now() - saved.at < TTL_MS) {
    cache = saved;
    return cache;
  }
  try {
    const map = await getQuotes(['133.USDCNH', '133.HKDCNH'], { maxAgeSec: 1800 });
    const usd = map.get('133.USDCNH')?.price;
    const hkd = map.get('133.HKDCNH')?.price;
    if (usd > 0 && hkd > 0) {
      cache = { at: Date.now(), rates: { CNY: 1, USD: usd, HKD: hkd }, source: 'USDCNH/HKDCNH' };
      setSetting('fx:rates', cache);
      return cache;
    }
  } catch {
    // 回退最近一次成功汇率
  }
  if (saved?.rates) {
    cache = saved;
    return cache;
  }
  return { at: 0, rates: { CNY: 1 }, source: null };
}

export function convertToCny(amount, currency, rates) {
  if (!Number.isFinite(Number(amount))) return null;
  const cur = currency || 'CNY';
  const rate = rates?.[cur];
  if (cur === 'CNY') return Number(amount);
  if (!rate) return null;
  return Number(amount) * rate;
}
