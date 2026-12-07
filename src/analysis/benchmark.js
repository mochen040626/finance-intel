import { getKlineCached } from '../services.js';
import { isAShareSymbol } from '../symbols.js';
import { round } from '../utils.js';

export const BENCHMARKS = {
  A: { code: '1.000300', name: '沪深300', market: 'A股' },
  HK: { code: '100.HSI', name: '恒生指数', market: '港股' },
  US: { code: '100.SPX', name: '标普500', market: '美股' },
};

export function marketOfSymbol(code) {
  const s = String(code || '');
  if (isAShareSymbol(s)) return 'A';
  if (/^116\./.test(s)) return 'HK';
  if (/^(105|106|107|153)\./.test(s)) return 'US';
  return null;
}

function marketWeights(positions, valueOf) {
  const weights = new Map();
  let total = 0;
  for (const p of positions) {
    const m = marketOfSymbol(p.code);
    if (!m) continue;
    const v = Math.max(0, Number(valueOf(p)) || 0);
    if (!v) continue;
    weights.set(m, (weights.get(m) || 0) + v);
    total += v;
  }
  if (!total) return [];
  return [...weights.entries()].map(([market, value]) => ({ market, weight: value / total }));
}

/**
 * 按持仓市场市值加权合成基准收益。缺失某个市场基准时剔除并重新归一化，同时给出警告。
 * dates 为组合的共同交易日；基准用前一交易日收盘前向填充，避免节假日造成缺口。
 * weightsAt(date) 可返回该日各市场权重（0-1），用于历史权重基准；缺失时回退当前权重。
 */
export async function benchmarkForPositions(positions, { dates = [], valueOf = (p) => p.marketValueCny ?? 0, weightsAt = null } = {}) {
  const weights = marketWeights(positions, valueOf);
  if (!weights.length) return { available: false, reason: '无法识别持仓市场，基准不可用', components: [], warnings: [] };
  if (dates.length < 25) return { available: false, reason: '共同交易日不足，基准不可用', components: [], warnings: [] };
  const warnings = [];
  const components = [];
  for (const item of weights) {
    const meta = BENCHMARKS[item.market];
    if (!meta) {
      warnings.push(`未配置 ${item.market} 市场基准`);
      continue;
    }
    try {
      const { data } = await getKlineCached(meta.code, { limit: 260 });
      if (!data?.length) {
        warnings.push(`${meta.name} 历史数据不可用`);
        continue;
      }
      components.push({ ...meta, weight: item.weight, data });
    } catch (err) {
      warnings.push(`${meta.name} 获取失败：${err.message}`);
    }
  }
  if (!components.length) return { available: false, reason: '所有市场基准均不可用', components: [], warnings };
  const weightSum = components.reduce((a, c) => a + c.weight, 0);
  for (const c of components) c.weight = c.weight / weightSum;
  const returns = [];
  let imputed = 0;
  let weightFallbackDays = 0;
  for (let i = 1; i < dates.length; i++) {
    const d0 = dates[i - 1];
    const d1 = dates[i];
    let composite = 0;
    let ok = true;
    let dayWeights = weightsAt ? weightsAt(d0) : null;
    let daySum = 0;
    if (dayWeights) {
      for (const c of components) daySum += Math.max(0, Number(dayWeights[c.market]) || 0);
    }
    if (!(daySum > 0)) {
      dayWeights = null;
      if (weightsAt) weightFallbackDays++;
    }
    for (const c of components) {
      const close = (date) => {
        let hit = null;
        for (const row of c.data) {
          if (row.date <= date) hit = row.close;
          else break;
        }
        return hit;
      };
      const a = close(d0);
      const b = close(d1);
      if (!(a > 0) || !(b > 0)) {
        ok = false;
        break;
      }
      const weight = dayWeights ? Math.max(0, Number(dayWeights[c.market]) || 0) / daySum : c.weight;
      composite += weight * (b / a - 1);
    }
    if (ok) returns.push(composite);
    else {
      imputed++;
      returns.push(0);
    }
  }
  if (imputed > Math.max(2, Math.floor(dates.length * 0.1))) {
    return { available: false, reason: `基准数据缺失 ${imputed} 天，超过可接受范围`, components: [], warnings };
  }
  if (imputed) warnings.push(`基准有 ${imputed} 天缺数据，按 0 收益处理`);
  if (weightFallbackDays) warnings.push(`基准有 ${weightFallbackDays} 天缺少持仓权重，已回退当前权重`);
  let cumulative = 1;
  for (const r of returns) cumulative *= 1 + r;
  const label =
    components.length === 1
      ? components[0].name
      : `混合基准（${components.map((c) => `${c.market} ${Math.round(c.weight * 100)}%`).join(' / ')}）${weightsAt ? ' · 历史权重' : ''}`;
  return {
    available: true,
    label,
    weightsMode: weightsAt ? 'historical' : 'current',
    components: components.map((c) => ({ market: c.market, name: c.name, code: c.code, weight: round(c.weight * 100, 2) })),
    returns,
    return: cumulative - 1,
    dates: dates.slice(1),
    warnings,
  };
}
