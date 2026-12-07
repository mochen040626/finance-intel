import { db, getSetting, setSetting } from '../db.js';
import { kline, marketBreadth, sectorRank, indexQuotes, INDICES } from '../sources/eastmoney.js';
import { sinaIndustries } from '../sources/sina.js';
import { marketDigest } from '../intel/store.js';
import { computeIndicators } from './indicators.js';
import { clamp, mapLimit, toBeijing } from '../utils.js';

const CACHE_KEY = 'market:state';
const TTL_SEC = 300;

export function cachedMarketState() {
  return getSetting(CACHE_KEY, null);
}

function sparkOf(klines) {
  return klines.slice(-30).map((k) => k.close);
}

export async function refreshMarketState() {
  const errors = [];
  const previous = cachedMarketState();
  const [indicesRes, breadthRes, inflowRes, outflowRes, conceptRes] = await Promise.allSettled([
    indexQuotes(),
    marketBreadth(),
    sectorRank({ type: 'industry', limit: 10, order: 'desc' }),
    sectorRank({ type: 'industry', limit: 10, order: 'asc' }),
    sectorRank({ type: 'concept', limit: 10, order: 'desc' }),
  ]);
  const indices = indicesRes.status === 'fulfilled' ? indicesRes.value : [];
  if (indicesRes.status === 'rejected') errors.push(`indices: ${indicesRes.reason.message}`);
  const breadth = breadthRes.status === 'fulfilled' ? breadthRes.value : null;
  if (breadthRes.status === 'rejected') errors.push(`breadth: ${breadthRes.reason.message}`);
  const inflow = inflowRes.status === 'fulfilled' ? inflowRes.value : [];
  const outflow = outflowRes.status === 'fulfilled' ? outflowRes.value : [];
  const concepts = conceptRes.status === 'fulfilled' ? conceptRes.value : [];

  let sectors = { inflow, outflow, concepts, source: 'eastmoney', note: '' };
  if (!inflow.length && !outflow.length) {
    if (previous?.sectors?.inflow?.length) {
      sectors = { ...previous.sectors, source: previous.sectors.source || 'cache', note: '资金流接口暂不可用，展示上次成功快照' };
    } else {
      try {
        const perf = (await sinaIndustries()).sort((a, b) => b.changePct - a.changePct);
        sectors = {
          inflow: [],
          outflow: [],
          concepts: [],
          perfTop: perf.slice(0, 10),
          perfBottom: perf.slice(-10).reverse(),
          source: 'sina',
          note: '东财资金流接口限流，当前展示新浪行业涨跌与领涨股',
        };
        if (!errors.length) errors.push('板块资金流不可用，已降级为新浪行业涨跌');
      } catch (err) {
        errors.push(`sector fallback: ${err.message}`);
      }
    }
  }

  const sparks = await mapLimit(indices, 3, async (idx) => {
    try {
      const ks = await kline({ secid: idx.secid }, { limit: 30 });
      return sparkOf(ks);
    } catch {
      return [];
    }
  });
  indices.forEach((idx, i) => {
    idx.spark = sparks[i] && !sparks[i].error ? sparks[i] : [];
  });

  const shIdx = indices.find((i) => i.code === '000001') || INDICES[0];
  let idxInd = null;
  try {
    const ks = await kline({ secid: shIdx.secid }, { limit: 120 });
    idxInd = computeIndicators(ks);
  } catch (err) {
    errors.push(`index kline: ${err.message}`);
  }

  const upRatio = breadth && breadth.up + breadth.down > 0 ? breadth.up / (breadth.up + breadth.down) : 0.5;
  const digest = marketDigest({ hours: 24, limit: 5 });
  let score = 50;
  const reasons = [];
  if (idxInd) {
    const L = idxInd.latest;
    if (L.ma20) {
      if (L.close > L.ma20) { score += 10; reasons.push('上证指数在20日线上方'); }
      else { score -= 10; reasons.push('上证指数跌破20日线'); }
    }
    if (L.ma60) {
      if (L.close > L.ma60) { score += 7; reasons.push('站上60日线，中期趋势未坏'); }
      else { score -= 7; reasons.push('位于60日线下方，中期偏弱'); }
    }
    if (L.ma20 && L.ma60 && L.ma20 > L.ma60) { score += 5; reasons.push('20日线高于60日线'); }
    else if (L.ma20 && L.ma60) { score -= 5; reasons.push('20日线低于60日线'); }
  }
  score += (upRatio - 0.5) * 34;
  if (upRatio >= 0.55) reasons.push(`上涨家数占比 ${(upRatio * 100).toFixed(0)}%，赚钱效应偏强`);
  else if (upRatio <= 0.4) reasons.push(`上涨家数占比 ${(upRatio * 100).toFixed(0)}%，亏钱效应明显`);
  if (digest.count > 0) {
    score += digest.sentiment * 10;
    reasons.push(`近24小时情报情绪${digest.sentiment >= 0.2 ? '偏多' : digest.sentiment <= -0.2 ? '偏空' : '中性'}（${digest.count} 条）`);
  }
  score = Math.round(clamp(score, 0, 100));
  const label = score >= 62 ? '进攻' : score <= 38 ? '防守' : '均衡';
  const regime = { score, label, upRatio, reasons: reasons.slice(0, 5), indexAboveMa20: idxInd?.latest?.ma20 ? idxInd.latest.close > idxInd.latest.ma20 : null };

  const state = {
    updatedAt: toBeijing(),
    indices,
    breadth,
    sectors,
    regime,
    newsSentiment: digest.sentiment,
    newsCount: digest.count,
    topIntel: digest.top,
    errors,
  };
  setSetting(CACHE_KEY, state);
  return state;
}

export async function getMarketState({ refresh = false } = {}) {
  const cached = cachedMarketState();
  if (cached && !refresh) {
    const age = (Date.now() - Date.parse(cached.updatedAt.replace(' ', 'T') + '+08:00')) / 1000;
    if (age < TTL_SEC) return cached;
  }
  if (cached && !refresh) {
    // 过期时先返回旧数据，后台刷新
    refreshMarketState().catch(() => {});
    return cached;
  }
  return refreshMarketState();
}

export function latestRunInfo() {
  return db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 1').get() || null;
}
