import { clamp } from '../utils.js';
import { computeIndicators, maxDrawdown } from './indicators.js';

function labelOf(score) {
  if (score >= 70) return '强势';
  if (score >= 55) return '偏强';
  if (score >= 45) return '中性';
  if (score >= 30) return '偏弱';
  return '弱势';
}

export function technicalSignal(klines, quote = null) {
  const ind = computeIndicators(klines);
  if (!ind) {
    return { available: false, score: 50, label: '数据不足', signals: ['日线数据不足 20 根，无法计算技术信号'], risk: {}, levels: {} };
  }
  const L = ind.latest;
  const A = ind.arrays;
  const price = quote?.price ?? L.close;
  const signals = [];
  const negativeSignals = [];
  let trend = 0;
  if (L.ma5 && price > L.ma5) { trend += 6; signals.push('价格站上5日线'); }
  else if (L.ma5) { negativeSignals.push('价格跌破5日线'); }
  if (L.ma5 && L.ma10 && L.ma5 > L.ma10) { trend += 6; signals.push('5日线在10日线上方'); }
  else if (L.ma5 && L.ma10) { negativeSignals.push('5日线在10日线下方'); }
  if (L.ma10 && L.ma20 && L.ma10 > L.ma20) { trend += 6; signals.push('10日线在20日线上方'); }
  else if (L.ma10 && L.ma20) { negativeSignals.push('10日线在20日线下方'); }
  if (L.ma20 && L.ma60 && L.ma20 > L.ma60) { trend += 8; signals.push('20日线在60日线上方（中期多头）'); }
  else if (L.ma20 && L.ma60) { negativeSignals.push('20日线在60日线下方（中期偏弱）'); }
  if (L.ma20 && price > L.ma20) { trend += 8; signals.push('收盘价站上20日线'); }
  else if (L.ma20) { negativeSignals.push('收盘价跌破20日线'); }
  const last = klines.length - 1;
  if (L.ma20 && A.ma20[last - 5] && L.ma20 > A.ma20[last - 5]) { trend += 6; signals.push('20日线向上'); }
  else if (L.ma20 && A.ma20[last - 5]) { negativeSignals.push('20日线向下'); }
  trend = clamp(trend, 0, 40);

  let momentum = 0;
  if (L.dif !== null && L.dea !== null && L.dif > L.dea) { momentum += 8; signals.push('MACD 位于多头区间'); }
  else if (L.dif !== null && L.dea !== null) { negativeSignals.push('MACD 位于空头区间'); }
  if (L.macd > 0 && L.macd > L.prevMacd) { momentum += 6; signals.push('MACD 红柱放大'); }
  else if (L.macd < 0 && L.macd < L.prevMacd) { negativeSignals.push('MACD 绿柱放大'); }
  if (L.prevDif !== null && L.prevDea !== null && L.prevDif <= L.prevDea && L.dif > L.dea) { momentum += 2; signals.push('MACD 金叉'); }
  if (L.rsi14 !== null) {
    if (L.rsi14 >= 50 && L.rsi14 <= 70) { momentum += 8; signals.push(`RSI ${L.rsi14.toFixed(0)} 偏强`); }
    else if (L.rsi14 > 70) { momentum += 3; signals.push(`RSI ${L.rsi14.toFixed(0)} 过热`); }
    else if (L.rsi14 >= 45) { momentum += 5; signals.push(`RSI ${L.rsi14.toFixed(0)} 中性`); }
    else if (L.rsi14 < 30) { momentum += 3; signals.push(`RSI ${L.rsi14.toFixed(0)} 超卖`); }
    else negativeSignals.push(`RSI ${L.rsi14.toFixed(0)} 偏弱`);
  }
  if (L.k !== null && L.d !== null && L.k > L.d) { momentum += 3; signals.push('KDJ 向上'); }
  else if (L.k !== null && L.d !== null) negativeSignals.push('KDJ 向下');
  if (L.k !== null && L.k < 80) momentum += 2;
  momentum = clamp(momentum, 0, 30);

  let volume = 0;
  const vr = L.volumeRatio20;
  const rising = (quote?.changePct ?? klines[last].pct ?? 0) > 0;
  if (vr) {
    if (vr >= 1.2 && rising) { volume = 15; signals.push(`量能放大至20日均量 ${vr.toFixed(1)} 倍`); }
    else if (vr >= 1.0) { volume = 9; signals.push(`量能温和（${vr.toFixed(1)} 倍均量）`); }
    else if (vr < 0.7) { volume = 3; negativeSignals.push('量能明显萎缩'); }
    else volume = 6;
  }

  let position = 0;
  const distHigh = L.high20 ? (L.high20 - price) / L.high20 : null;
  if (distHigh !== null) {
    if (distHigh <= 0.03) { position += 10; signals.push('接近20日新高'); }
    else if (distHigh <= 0.08) { position += 7; }
    else if (distHigh > 0.15) { position += 2; negativeSignals.push('距20日高点超过15%'); }
    else position += 4;
  }
  if (L.bollMid && L.bollUpper) {
    if (price >= L.bollMid && price <= L.bollUpper) position += 5;
    else if (price > L.bollUpper) { position += 2; signals.push('突破布林上轨，短线偏热'); }
    else if (price < L.bollMid) negativeSignals.push('位于布林中轨下方');
  }
  position = clamp(position, 0, 15);

  const score = Math.round(trend + momentum + volume + position);
  const closes = klines.map((k) => k.close);
  const belowPrice = [L.ma20, L.low20, L.low60, L.bollLower].filter((v) => v && v < price);
  const abovePrice = [L.ma20, L.high20, L.high60, L.bollUpper].filter((v) => v && v > price);
  const support = belowPrice.length ? Math.max(...belowPrice) : (L.low60 || price * 0.9);
  const resistance = abovePrice.length ? Math.min(...abovePrice) : price + (L.atr14 || 0);
  const stopRef = Math.min(price * 0.97, Math.max((L.ma20 || 0) * 0.97, price - 2 * (L.atr14 || 0)));
  return {
    available: true,
    score,
    label: labelOf(score),
    parts: { trend, momentum, volume, position },
    signals: signals.slice(0, 7),
    negativeSignals: negativeSignals.slice(0, 6),
    risk: {
      atrPct: L.atrPct,
      volatility20: L.volatility20,
      volatility60: L.volatility60,
      maxDrawdown60: maxDrawdown(closes.slice(-60)),
      distFromHigh20: distHigh !== null ? distHigh * 100 : null,
    },
    levels: {
      support: Number.isFinite(support) ? Math.round(support * 100) / 100 : null,
      resistance: Number.isFinite(resistance) ? Math.round(resistance * 100) / 100 : null,
      stopRef: Number.isFinite(stopRef) ? Math.round(stopRef * 100) / 100 : null,
    },
    latest: L,
    arrays: A,
  };
}
