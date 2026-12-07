export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

export function ema(values, n) {
  const out = new Array(values.length).fill(null);
  if (!values.length) return out;
  const k = 2 / (n + 1);
  let prev = values[0];
  out[0] = prev;
  for (let i = 1; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function macd(values, fast = 12, slow = 26, signal = 9) {
  const eFast = ema(values, fast);
  const eSlow = ema(values, slow);
  const dif = values.map((_, i) => (eFast[i] !== null && eSlow[i] !== null ? eFast[i] - eSlow[i] : null));
  const dea = ema(dif.map((v) => v ?? 0), signal);
  const hist = dif.map((v, i) => (v !== null ? (v - dea[i]) * 2 : null));
  return { dif, dea, hist };
}

export function rsi(values, n = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / n;
  let avgLoss = loss / n;
  out[n] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = n + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    avgGain = (avgGain * (n - 1) + g) / n;
    avgLoss = (avgLoss * (n - 1) + l) / n;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function kdj(klines, n = 9, kSmooth = 3, dSmooth = 3) {
  const K = new Array(klines.length).fill(null);
  const D = new Array(klines.length).fill(null);
  const J = new Array(klines.length).fill(null);
  let prevK = 50;
  let prevD = 50;
  for (let i = 0; i < klines.length; i++) {
    if (i < n - 1) continue;
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - n + 1; j <= i; j++) {
      hi = Math.max(hi, klines[j].high);
      lo = Math.min(lo, klines[j].low);
    }
    const rsv = hi === lo ? 50 : ((klines[i].close - lo) / (hi - lo)) * 100;
    prevK = ((kSmooth - 1) * prevK + rsv) / kSmooth;
    prevD = ((dSmooth - 1) * prevD + prevK) / dSmooth;
    K[i] = prevK;
    D[i] = prevD;
    J[i] = 3 * prevK - 2 * prevD;
  }
  return { k: K, d: D, j: J };
}

export function boll(values, n = 20, mult = 2) {
  const mid = sma(values, n);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  for (let i = n - 1; i < values.length; i++) {
    const slice = values.slice(i - n + 1, i + 1);
    const m = mid[i];
    const sd = Math.sqrt(slice.reduce((a, v) => a + (v - m) ** 2, 0) / n);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { mid, upper, lower };
}

export function atr(klines, n = 14) {
  const out = new Array(klines.length).fill(null);
  if (!klines.length) return out;
  const tr = klines.map((k, i) => {
    if (i === 0) return k.high - k.low;
    const pc = klines[i - 1].close;
    return Math.max(k.high - k.low, Math.abs(k.high - pc), Math.abs(k.low - pc));
  });
  let prev = null;
  for (let i = 0; i < klines.length; i++) {
    if (i === n - 1) {
      prev = tr.slice(0, n).reduce((a, b) => a + b, 0) / n;
      out[i] = prev;
    } else if (i >= n) {
      prev = (prev * (n - 1) + tr[i]) / n;
      out[i] = prev;
    }
  }
  return out;
}

export function stdev(arr) {
  if (arr.length < 2) return 0;
  const m = arr.reduce((a, b) => a + b, 0) / arr.length;
  return Math.sqrt(arr.reduce((a, v) => a + (v - m) ** 2, 0) / arr.length);
}

export function computeIndicators(klines) {
  if (!klines || klines.length < 20) return null;
  const closes = klines.map((k) => k.close);
  const vols = klines.map((k) => k.volume || 0);
  const { dif, dea, hist } = macd(closes);
  const r = rsi(closes, 14);
  const kd = kdj(klines);
  const bands = boll(closes, 20, 2);
  const atrArr = atr(klines, 14);
  const ma5 = sma(closes, 5);
  const ma10 = sma(closes, 10);
  const ma20 = sma(closes, 20);
  const ma60 = sma(closes, 60);
  const rets = [];
  for (let i = 1; i < closes.length; i++) rets.push(closes[i] / closes[i - 1] - 1);
  const last = closes.length - 1;
  const latest = {
    close: closes[last],
    ma5: ma5[last],
    ma10: ma10[last],
    ma20: ma20[last],
    ma60: ma60[last],
    dif: dif[last],
    dea: dea[last],
    macd: hist[last],
    rsi14: r[last],
    k: kd.k[last],
    d: kd.d[last],
    j: kd.j[last],
    bollMid: bands.mid[last],
    bollUpper: bands.upper[last],
    bollLower: bands.lower[last],
    atr14: atrArr[last],
    atrPct: atrArr[last] && closes[last] ? (atrArr[last] / closes[last]) * 100 : null,
    vol5: vols.slice(-5).reduce((a, b) => a + b, 0) / 5,
    vol20: vols.slice(-20).reduce((a, b) => a + b, 0) / 20,
    high20: Math.max(...klines.slice(-20).map((k) => k.high)),
    low20: Math.min(...klines.slice(-20).map((k) => k.low)),
    high60: Math.max(...klines.slice(-60).map((k) => k.high)),
    low60: Math.min(...klines.slice(-60).map((k) => k.low)),
    volatility20: stdev(rets.slice(-20)) * Math.sqrt(252) * 100,
    volatility60: stdev(rets.slice(-60)) * Math.sqrt(252) * 100,
    prevMacd: hist[last - 1],
    prevDif: dif[last - 1],
    prevDea: dea[last - 1],
    prevK: kd.k[last - 1],
    prevD: kd.d[last - 1],
  };
  latest.volumeRatio20 = latest.vol20 ? latest.vol5 / latest.vol20 : null;
  return { arrays: { ma5, ma10, ma20, ma60, dif, dea, macd: hist, rsi: r, k: kd.k, d: kd.d, j: kd.j, bollMid: bands.mid, bollUpper: bands.upper, bollLower: bands.lower, atr: atrArr }, latest };
}

export function maxDrawdown(values) {
  let peak = -Infinity;
  let mdd = 0;
  for (const v of values) {
    peak = Math.max(peak, v);
    mdd = Math.min(mdd, v / peak - 1);
  }
  return mdd * 100;
}
