import { clamp, round, toBeijing } from '../utils.js';
import { technicalSignal } from './signal.js';
import { sentimentLabel } from '../intel/store.js';

export function intelScore(summary) {
  if (!summary || !summary.count) {
    return { score: 50, count: 0, sentiment: 0, label: '无情报', detail: '近7日没有匹配到个股情报' };
  }
  const balance = (summary.positive - summary.negative) / Math.max(1, summary.count);
  const volume = Math.min(8, Math.log2(summary.count + 1) * 3);
  const score = Math.round(clamp(50 + summary.sentiment * 40 + balance * 12 + volume, 0, 100));
  return {
    score,
    count: summary.count,
    sentiment: summary.sentiment,
    positive: summary.positive,
    negative: summary.negative,
    label: sentimentLabel(summary.sentiment),
    detail: `近7日 ${summary.count} 条情报，偏多 ${summary.positive} 条、偏空 ${summary.negative} 条`,
  };
}

function decide({ composite, tech, intel, market, position, quote }) {
  const holding = position && position.qty > 0;
  let label;
  let action;
  if (composite >= 65) {
    label = '偏多';
    action = holding ? '持有，回踩关键支撑可分批加' : '可小仓关注，等回踩确认再介入';
  } else if (composite >= 52) {
    label = '中性偏多';
    action = holding ? '持有观察，上移止损' : '观察，等待放量突破';
  } else if (composite >= 40) {
    label = '中性';
    action = holding ? '持有观察，严格执行止损' : '观望';
  } else {
    label = '偏空';
    action = holding ? '减仓或严格止损' : '回避';
  }
  // 情报与技术背离时降级
  if (intel.score < 40 && tech.score < 55 && label === '偏多') {
    action = holding ? '持有但降低仓位，情报面偏空' : '暂不介入，情报面偏空';
    label = '中性';
  }
  // 市场防守时压制进攻性动作
  if (market?.regime?.label === '防守' && /可小仓关注/.test(action)) {
    action = '等待市场企稳，暂缓新建仓位';
  }
  if (quote?.changePct != null && quote.changePct > 7 && !holding) {
    action = '短线涨幅过大，不追高，等回踩';
  }
  if (!holding && intel.score >= 68 && tech.score >= 60) {
    action = '情报与技术共振，可小仓试错并设好止损';
  }
  return { label, action, holding };
}

export function buildAdvice({ code, name, quote, kline, summary, market, position, portfolioWarnings = [], currency = 'CNY' }) {
  const unit = currency === 'HKD' ? '港元' : currency === 'USD' ? '美元' : '元';
  const tech = technicalSignal(kline, quote);
  const intel = intelScore(summary);
  const marketScore = market?.regime?.score ?? 50;
  const composite = Math.round(tech.score * 0.55 + intel.score * 0.25 + marketScore * 0.2);
  const { label, action, holding } = decide({ composite, tech, intel, market, position, quote });
  const spread = Math.max(tech.score, intel.score, marketScore) - Math.min(tech.score, intel.score, marketScore);
  const confidence = Math.round(clamp(70 - spread * 0.5 + (tech.available ? 8 : -15), 30, 88));

  const reasons = [];
  const techSignals = tech.score >= 50 ? tech.signals : [...(tech.negativeSignals || []), ...(tech.signals || [])];
  for (const s of techSignals.slice(0, 3)) reasons.push(`技术：${s}`);
  reasons.push(`情报：${intel.detail}${intel.count ? `，情绪${intel.label}` : ''}`);
  if (market?.regime) reasons.push(`市场：${market.regime.label}（${market.regime.score} 分）${market.regime.reasons?.[0] ? `，${market.regime.reasons[0]}` : ''}`);
  if (intel.count && summary?.top?.length) {
    const top = summary.top[0];
    reasons.push(`关键情报：${top.title}（${top.source}）`);
  }

  const risks = [];
  if (tech.risk?.volatility20) risks.push(`20日年化波动率约 ${tech.risk.volatility20.toFixed(1)}%`);
  if (tech.risk?.maxDrawdown60 != null) risks.push(`近60日最大回撤 ${tech.risk.maxDrawdown60.toFixed(1)}%`);
  if (intel.count && intel.sentiment < -0.2) risks.push('近期情报偏空，事件冲击尚未消化');
  if (market?.regime?.label === '防守') risks.push('大盘处于防守区，个股逆势难度大');
  if (quote?.pe != null && quote.pe > 60) risks.push(`动态市盈率 ${quote.pe.toFixed(0)} 倍，估值偏高`);
  if (holding && position.pnlPct < -8) risks.push(`当前浮亏 ${position.pnlPct.toFixed(1)}%，需要检查止损纪律`);
  for (const w of portfolioWarnings.slice(0, 2)) risks.push(`组合层面：${w}`);

  const levels = tech.levels || {};
  const invalidation = levels.stopRef
    ? `若收盘跌破 ${levels.stopRef} ${unit}（20日线下方3%或2倍ATR的较近者），当前技术判断失效。`
    : '关键支撑位数据不足，建议缩小仓位观察。';

  let positionPlan = null;
  if (holding) {
    positionPlan = {
      qty: position.qty,
      avgCost: round(position.avgCost, 3),
      price: quote?.price ?? null,
      pnl: position.pnl ?? null,
      pnlPct: position.pnlPct ?? null,
      text: `当前持有 ${position.qty} 股，成本 ${position.avgCost.toFixed(2)} ${unit}。${label === '偏空' ? '建议降低仓位并保留现金。' : label === '偏多' ? '趋势未坏，可持有并上移止损。' : '维持仓位，等待方向选择。'}`,
    };
  } else {
    positionPlan = {
      qty: 0,
      text: `当前无持仓。${action}。若试错，单笔风险建议不超过总资金的 1%-2%，止损参考 ${levels.stopRef ?? '关键支撑'} ${unit}。`,
    };
  }

  return {
    code: String(code),
    name: name || quote?.name || '',
    currency,
    generatedAt: toBeijing(),
    price: quote?.price ?? null,
    changePct: quote?.changePct ?? null,
    composite,
    confidence,
    verdict: { label, action },
    scores: { technical: tech.score, intel: intel.score, market: marketScore },
    technical: { label: tech.label, parts: tech.parts, signals: tech.signals, negativeSignals: tech.negativeSignals || [], risk: tech.risk, levels },
    intelligence: intel,
    market: market?.regime ? { label: market.regime.label, score: market.regime.score, reasons: market.regime.reasons } : null,
    reasons: reasons.slice(0, 6),
    risks: risks.slice(0, 6),
    invalidation,
    positionPlan,
    disclaimer: '以上为基于公开数据的规则化研究结论，不构成投资建议；市场有风险，决策需自行判断。',
  };
}
