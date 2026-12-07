import { getKlineCached } from '../services.js';
import { clamp, mapLimit, round } from '../utils.js';
import { benchmarkForPositions } from './benchmark.js';
import { maxDrawdown } from './indicators.js';

export function pearson(x, y) {
  const n = Math.min(x.length, y.length);
  if (n < 3) return null;
  const xs = x.slice(x.length - n);
  const ys = y.slice(y.length - n);
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    cov += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  if (vx === 0 || vy === 0) return null;
  return cov / Math.sqrt(vx * vy);
}

export function stdev(arr) {
  if (arr.length < 2) return 0;
  const m = arr.reduce((a, b) => a + b, 0) / arr.length;
  return Math.sqrt(arr.reduce((a, v) => a + (v - m) ** 2, 0) / (arr.length - 1));
}

export function riskMetricsFromReturns({ returnsByCode, weights, benchmarkReturns = null, codes = null, industryWeights = null }) {
  const keys = (codes || Object.keys(returnsByCode)).filter((c) => (weights[c] || 0) > 0 && returnsByCode[c]?.length);
  if (!keys.length) return null;
  const n = Math.min(...keys.map((c) => returnsByCode[c].length));
  if (n < 20) return null;
  const port = new Array(n).fill(0);
  for (const c of keys) {
    const r = returnsByCode[c].slice(-n);
    for (let i = 0; i < n; i++) port[i] += r[i] * weights[c];
  }
  const equity = [];
  let v = 100;
  for (const r of port) {
    v *= 1 + r;
    equity.push(v);
  }
  const vol = stdev(port) * Math.sqrt(252) * 100;
  const annualized = (port.reduce((a, b) => a + b, 0) / port.length) * 252 * 100;
  const mdd = maxDrawdown(equity);
  const hhi = keys.reduce((a, c) => a + (weights[c] || 0) ** 2, 0);
  const effectivePositions = hhi > 0 ? 1 / hhi : 0;
  const iw = industryWeights || {};
  const industryHhi = Object.values(iw).reduce((a, w) => a + w ** 2, 0);
  const corrPairs = [];
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const corr = pearson(returnsByCode[keys[i]].slice(-n), returnsByCode[keys[j]].slice(-n));
      if (corr !== null) corrPairs.push({ a: keys[i], b: keys[j], value: round(corr, 3) });
    }
  }
  corrPairs.sort((a, b) => b.value - a.value);
  let beta = null;
  let benchmarkCorr = null;
  if (benchmarkReturns && benchmarkReturns.length >= n) {
    const br = benchmarkReturns.slice(-n);
    const meanP = port.reduce((s, x) => s + x, 0) / n;
    const meanB = br.reduce((s, x) => s + x, 0) / n;
    const cov = port.reduce((a, r, i) => a + (r - meanP) * (br[i] - meanB), 0) / (n - 1);
    const varb = stdev(br) ** 2;
    beta = varb > 0 ? round(cov / varb, 3) : null;
    benchmarkCorr = round(pearson(port, br), 3);
  }
  const diversificationScore = Math.round(clamp(100 - hhi * 70 - industryHhi * 30, 0, 100));
  const riskLevel = vol >= 30 ? '高' : vol >= 15 ? '中' : '低';
  return {
    days: n,
    volatility: round(vol, 2),
    annualizedReturn: round(annualized, 2),
    sharpe: vol > 0 ? round((annualized - 2) / vol, 2) : null,
    maxDrawdown: round(mdd, 2),
    beta,
    benchmarkCorrelation: benchmarkCorr,
    hhi: round(hhi, 3),
    effectivePositions: round(effectivePositions, 2),
    diversificationScore,
    riskLevel,
    maxPairCorrelation: corrPairs[0]?.value ?? null,
    correlations: corrPairs.slice(0, 12),
    equity: equity.filter((_, i) => i % Math.max(1, Math.floor(equity.length / 90)) === 0),
  };
}

export async function portfolioRisk(portfolio) {
  const positions = portfolio.positions.filter((p) => p.qty > 0);
  if (!positions.length) {
    return { available: false, reason: '暂无持仓，无法计算组合风险', warnings: [], correlations: [], industries: [] };
  }
  const valueOf = (p) => p.marketValueCny ?? (p.currency === 'CNY' ? (p.marketValue ?? 0) : 0);
  const totalValue = positions.reduce((a, p) => a + valueOf(p), 0);
  if (totalValue <= 0) return { available: false, reason: '持仓市值缺失，无法计算组合风险', warnings: [], correlations: [], industries: [] };
  const top = [...positions].sort((a, b) => valueOf(b) - valueOf(a)).slice(0, 10);
  const warnings = [];
  if (positions.length > top.length) warnings.push(`组合风险仅计算前 ${top.length} 大持仓（共 ${positions.length} 只）`);

  const klines = await mapLimit(top, 3, async (p) => {
    try {
      const { data } = await getKlineCached(p.code, { limit: 180 });
      return { code: p.code, name: p.name, data };
    } catch {
      return { code: p.code, name: p.name, data: [] };
    }
  });
  const usable = klines.filter((k) => !k.error && k.data.length >= 40);
  const excluded = klines.filter((k) => k.error || k.data.length < 40).map((k) => k.name || k.code);
  if (excluded.length) warnings.push(`${excluded.join('、')} 历史数据不足，未纳入风险计算`);
  if (!usable.length) return { available: false, reason: '持仓缺少足够的日线数据', warnings, correlations: [], industries: [] };

  const maps = new Map(usable.map((k) => [k.code, new Map(k.data.map((d) => [d.date, d.close]))]));
  let dates = [...maps.get(usable[0].code).keys()].sort();
  for (const k of usable.slice(1)) {
    const s = maps.get(k.code);
    dates = dates.filter((d) => s.has(d));
  }
  dates = dates.slice(-120);
  if (dates.length < 25) return { available: false, reason: '共同交易日不足，无法计算相关性', warnings, correlations: [], industries: [] };

  const usableValue = usable.reduce((a, k) => a + valueOf(positions.find((p) => p.code === k.code) || {}), 0);
  const weights = {};
  for (const k of usable) {
    const p = positions.find((x) => x.code === k.code);
    weights[k.code] = usableValue > 0 ? valueOf(p || {}) / usableValue : 0;
  }
  const returnsByCode = {};
  for (const k of usable) {
    const map = maps.get(k.code);
    const rets = [];
    for (let i = 1; i < dates.length; i++) {
      const prev = map.get(dates[i - 1]);
      const cur = map.get(dates[i]);
      rets.push(prev ? cur / prev - 1 : 0);
    }
    returnsByCode[k.code] = rets;
  }

  const industryWeights = {};
  for (const p of positions) {
    const w = valueOf(p) / totalValue;
    const name = p.industry || '其他';
    industryWeights[name] = (industryWeights[name] || 0) + w;
  }

  let benchmarkReturns = null;
  let benchmark = { available: false, reason: '基准不可用' };
  try {
    const positionsForBenchmark = positions.filter((p) => usable.some((k) => k.code === p.code));
    const bm = await benchmarkForPositions(positionsForBenchmark, { dates, valueOf });
    if (bm.available) {
      benchmarkReturns = bm.returns;
      benchmark = {
        available: true,
        label: bm.label,
        components: bm.components,
        return: round((bm.return || 0) * 100, 2),
      };
      if (bm.warnings?.length) warnings.push(...bm.warnings);
    } else {
      benchmark = bm;
      warnings.push(`基准不可用：${bm.reason}`);
    }
  } catch (err) {
    benchmark = { available: false, reason: err.message };
    warnings.push(`基准计算失败：${err.message}`);
  }

  const metrics = riskMetricsFromReturns({ returnsByCode, weights, benchmarkReturns, industryWeights });
  if (!metrics) return { available: false, reason: '收益序列不足', warnings, correlations: [], industries: [] };

  const allocations = usable.map((k) => {
    const p = positions.find((x) => x.code === k.code);
    return { code: k.code, name: p?.name || k.name, weight: round(weights[k.code] * 100, 2), industry: p?.industry || '其他' };
  }).sort((a, b) => b.weight - a.weight);

  const topWeight = allocations[0]?.weight || 0;
  if (topWeight > 35) warnings.push(`单一标的 ${allocations[0].name} 权重 ${topWeight.toFixed(1)}%，建议降至 35% 以下`);
  const topIndustry = Object.entries(industryWeights).sort((a, b) => b[1] - a[1])[0];
  if (topIndustry && topIndustry[1] * 100 > 50) warnings.push(`行业 ${topIndustry[0]} 暴露 ${(topIndustry[1] * 100).toFixed(1)}%，行业集中度偏高`);
  const highCorr = metrics.correlations.find((c) => c.value >= 0.85);
  if (highCorr) {
    const a = allocations.find((x) => x.code === highCorr.a)?.name || highCorr.a;
    const b = allocations.find((x) => x.code === highCorr.b)?.name || highCorr.b;
    warnings.push(`${a} 与 ${b} 相关性 ${highCorr.value}，分散效果有限`);
  }
  if (metrics.diversificationScore < 40) warnings.push(`分散度评分 ${metrics.diversificationScore}/100，建议增加低相关标的或降低单一暴露`);
  if (metrics.riskLevel === '高') warnings.push(`组合年化波动率 ${metrics.volatility}%，属于高风险区间`);

  return {
    available: true,
    asOf: dates[dates.length - 1],
    period: { from: dates[0], to: dates[dates.length - 1], days: dates.length },
    metrics,
    benchmark,
    allocations,
    industries: Object.entries(industryWeights)
      .map(([name, w]) => ({ name, weight: round(w * 100, 2) }))
      .sort((a, b) => b.weight - a.weight),
    correlations: metrics.correlations,
    warnings,
    excluded,
  };
}
