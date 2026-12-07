import { db } from '../db.js';
import { bjDate, toBeijing } from '../utils.js';
import { getMarketState } from './market.js';
import { watchlistWithSignals } from './watch.js';
import { portfolioSummary } from './portfolio.js';
import { portfolioRisk } from './risk.js';
import { marketDigest, sentimentLabel } from '../intel/store.js';
import { intelScore } from './advisor.js';

function fmt(v, digits = 2) {
  return Number.isFinite(v) ? v.toFixed(digits) : '—';
}

export async function generateBrief({ force = false } = {}) {
  const date = bjDate();
  const existing = db.prepare('SELECT * FROM briefs WHERE date = ?').get(date);
  if (existing && !force) return { cached: true, ...JSON.parse(existing.json) };

  const [market, watch, portfolio] = await Promise.all([getMarketState(), watchlistWithSignals({ concurrency: 3 }), portfolioSummary()]);
  const risk = await portfolioRisk(portfolio);
  const digest = marketDigest({ hours: 24, limit: 20 });

  const watchRows = watch.map((w) => {
    const intel = w.intel ? intelScore(w.intel) : { score: 50, count: 0, sentiment: 0, label: '无情报' };
    return {
      code: w.code,
      displayCode: w.displayCode || w.code,
      currency: w.currency || 'CNY',
      name: w.name,
      price: w.price,
      changePct: w.changePct,
      signalScore: w.signal?.score ?? null,
      signalLabel: w.signal?.label ?? null,
      intelScore: intel.score,
      intelLabel: intel.label,
      intelCount: intel.count,
      levels: w.signal?.levels || null,
    };
  });

  const opps = watchRows
    .filter((w) => (w.signalScore ?? 0) >= 62 && w.intelScore >= 50)
    .sort((a, b) => (b.signalScore + b.intelScore) - (a.signalScore + a.intelScore))
    .slice(0, 5);
  const avoids = watchRows
    .filter((w) => (w.signalScore ?? 100) <= 38 || w.intelScore <= 35)
    .sort((a, b) => a.signalScore - b.signalScore)
    .slice(0, 5);

  const holdingCodes = new Set(portfolio.positions.map((p) => p.code));
  const heldRisks = portfolio.positions
    .filter((p) => (p.pnlPct ?? 0) < -8 || (watchRows.find((w) => w.code === p.code)?.signalScore ?? 50) <= 38)
    .map((p) => ({ code: p.code, name: p.name, pnlPct: p.pnlPct, reason: (p.pnlPct ?? 0) < -8 ? '浮亏超过8%' : '技术面转弱' }));

  const regime = market.regime || { label: '未知', score: 50, reasons: [] };
  const idxText = (market.indices || [])
    .slice(0, 4)
    .map((i) => `${i.name} ${fmt(i.changePct)}%`)
    .join('，');
  const summary = [
    `市场处于【${regime.label}】区间（${regime.score} 分）。${idxText || ''}。`,
    market.breadth
      ? `全市场上涨 ${market.breadth.up} 家、下跌 ${market.breadth.down} 家${Number.isFinite(market.breadth.medianPct) ? `，中位数涨跌幅 ${fmt(market.breadth.medianPct)}%` : ''}。`
      : '',
    `近24小时情报 ${digest.count} 条，整体情绪${sentimentLabel(digest.sentiment)}。`,
    market.sectors?.inflow?.length ? `主力净流入靠前板块：${market.sectors.inflow.slice(0, 3).map((s) => `${s.name}（${fmt(s.mainNetInflow / 1e8, 1)}亿）`).join('、')}。` : '',
    !market.sectors?.inflow?.length && market.sectors?.perfTop?.length ? `行业领涨：${market.sectors.perfTop.slice(0, 3).map((s) => `${s.name}（${fmt(s.changePct)}%）`).join('、')}；领跌：${market.sectors.perfBottom.slice(0, 3).map((s) => `${s.name}（${fmt(s.changePct)}%）`).join('、')}。` : '',
    risk.available ? `组合年化波动 ${risk.metrics.volatility}%，最大回撤 ${risk.metrics.maxDrawdown}%，分散度 ${risk.metrics.diversificationScore}/100。` : '',
  ].filter(Boolean).join('');

  const payload = {
    date,
    generatedAt: toBeijing(),
    summary,
    market: {
      regime,
      indices: (market.indices || []).map((i) => ({ code: i.code, name: i.name, price: i.price, changePct: i.changePct, spark: i.spark })),
      breadth: market.breadth,
      inflow: (market.sectors?.inflow || []).slice(0, 5),
      outflow: (market.sectors?.outflow || []).slice(0, 5),
      sectorSource: market.sectors?.source || null,
      sectorNote: market.sectors?.note || '',
      perfTop: (market.sectors?.perfTop || []).slice(0, 5),
      perfBottom: (market.sectors?.perfBottom || []).slice(0, 5),
      newsSentiment: digest.sentiment,
      newsCount: digest.count,
    },
    intel: { count: digest.count, sentiment: digest.sentiment, tags: digest.tags.slice(0, 8), sectors: digest.sectors.slice(0, 8), top: digest.top.slice(0, 10) },
    watchlist: { rows: watchRows, opportunities: opps, avoid: avoids },
    portfolio: {
      totals: portfolio.totals,
      positions: portfolio.positions.map((p) => ({
        code: p.code,
        displayCode: p.displayCode || p.code,
        currency: p.currency || 'CNY',
        name: p.name,
        qty: p.qty,
        price: p.price,
        pnlPct: p.pnlPct,
        weight: portfolio.allocation.find((a) => a.code === p.code)?.weight ?? null,
      })),
      warnings: portfolio.warnings,
      risks: heldRisks,
      holdingCount: holdingCodes.size,
      risk: risk.available
        ? { metrics: risk.metrics, warnings: risk.warnings, industries: risk.industries }
        : { available: false, reason: risk.reason || '暂无持仓' },
    },
    actions: {
      do: opps.slice(0, 3).map((w) => `${w.name}（${w.displayCode}）技术 ${w.signalScore} 分、情报 ${w.intelLabel}，等回踩 ${w.levels?.support ?? '支撑位'} 附近再评估`),
      dont: avoids.slice(0, 3).map((w) => `${w.name}（${w.displayCode}）技术走弱，暂不参与`),
      risk: [...heldRisks.map((r) => `${r.name}（${r.code}）${r.reason}，检查止损`), ...(risk.warnings || [])].slice(0, 6),
    },
    disclaimer: '本简报由公开数据自动生成，仅用于研究参考，不构成投资建议。',
  };
  payload.markdown = toMarkdown(payload);
  db.prepare('INSERT INTO briefs(date, json, created_at) VALUES(?, ?, ?) ON CONFLICT(date) DO UPDATE SET json = excluded.json, created_at = excluded.created_at').run(
    date,
    JSON.stringify(payload),
    payload.generatedAt,
  );
  return { cached: false, ...payload };
}

export function toMarkdown(b) {
  const lines = [];
  lines.push(`# 理财情报日报 · ${b.date}`);
  lines.push('');
  lines.push(b.summary);
  lines.push('');
  lines.push('## 大盘');
  for (const i of b.market.indices) lines.push(`- ${i.name}：${i.price ?? '—'}（${fmt(i.changePct)}%）`);
  if (b.market.breadth) lines.push(`- 涨跌家数：${b.market.breadth.up} / ${b.market.breadth.down}${Number.isFinite(b.market.breadth.medianPct) ? `，中位数 ${fmt(b.market.breadth.medianPct)}%` : ''}`);
  lines.push('');
  lines.push('## 板块资金');
  if (b.market.inflow.length) {
    lines.push(`- 流入：${b.market.inflow.map((s) => `${s.name} ${fmt(s.mainNetInflow / 1e8, 1)}亿`).join('、') || '—'}`);
    lines.push(`- 流出：${b.market.outflow.map((s) => `${s.name} ${fmt(s.mainNetInflow / 1e8, 1)}亿`).join('、') || '—'}`);
  } else if (b.market.perfTop?.length) {
    lines.push(`- 领涨：${b.market.perfTop.map((s) => `${s.name} ${fmt(s.changePct)}%`).join('、')}`);
    lines.push(`- 领跌：${b.market.perfBottom.map((s) => `${s.name} ${fmt(s.changePct)}%`).join('、')}`);
    if (b.market.sectorNote) lines.push(`- 说明：${b.market.sectorNote}`);
  } else {
    lines.push('- 数据暂不可用');
  }
  lines.push('');
  lines.push('## 重要情报');
  for (const it of b.intel.top.slice(0, 8)) {
    lines.push(`- [${it.importance.toFixed(2)}] ${it.title}（${it.source}，${it.publishedAt}）`);
  }
  lines.push('');
  lines.push('## 自选机会');
  for (const o of b.watchlist.opportunities) lines.push(`- ${o.name}（${o.displayCode || o.code}）技术 ${o.signalScore} / 情报 ${o.intelLabel}`);
  lines.push('');
  lines.push('## 持仓与风险');
  lines.push(`- 市值 ${b.portfolio.totals.marketValue} 元，浮动盈亏 ${b.portfolio.totals.unrealized} 元，已实现 ${b.portfolio.totals.realized} 元${b.portfolio.totals.mixedCurrency ? '（非人民币持仓按当前汇率折算）' : ''}`);
  if (b.portfolio.risk?.metrics) {
    const m = b.portfolio.risk.metrics;
    lines.push(`- 年化波动 ${m.volatility}%，最大回撤 ${m.maxDrawdown}%，夏普 ${m.sharpe ?? '—'}，Beta ${m.beta ?? '—'}，分散度 ${m.diversificationScore}/100`);
  }
  for (const w of b.portfolio.warnings) lines.push(`- [警告] ${w}`);
  for (const r of b.portfolio.risks) lines.push(`- ${r.name}：${r.reason}`);
  lines.push('');
  lines.push(`> ${b.disclaimer}`);
  return lines.join('\n');
}
