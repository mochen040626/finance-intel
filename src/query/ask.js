import { searchSecuritiesLocal } from '../db.js';
import { resolveSymbol, taggerStats, matchSectors } from '../intel/tagger.js';
import { ensureSecurities } from '../ingest/collector.js';
import { searchRemote } from '../sources/eastmoney.js';
import { canonicalizeSearchHit, currencyOfSymbol, displayCode, isAShareSymbol, isSymbolInput } from '../symbols.js';
import { getQuote, getKlineCached } from '../services.js';
import { technicalSignal } from '../analysis/signal.js';
import { intelForSymbol, intelSummary, marketDigest, queryIntel, sentimentLabel } from '../intel/store.js';
import { evidenceChain, searchEvidence } from '../intel/evidence.js';
import { getMarketState } from '../analysis/market.js';
import { buildAdvice } from '../analysis/advisor.js';
import { portfolioSummary, computePositions, addTrade, listTrades } from '../analysis/portfolio.js';
import { portfolioRisk } from '../analysis/risk.js';
import { addWatch, removeWatch } from '../analysis/watch.js';
import { addAlert, alertLabel } from '../analysis/alerts.js';
import { generateBrief } from '../analysis/brief.js';
import { backtestSignal } from '../analysis/backtest.js';
import { collectIntel, collectMarket } from '../ingest/collector.js';
import { llmChat, llmChatWithTools } from './llm.js';
import { checkFactConsistency } from './fact-guard.js';
import { LLM_TOOL_DEFS, LLM_TOOL_NAMES, runLlmTool } from './llm-tools.js';
import { bjDate, fmtPct, mapLimit } from '../utils.js';

const NEED_SYMBOL = new Set(['quote', 'advice', 'trade', 'alert', 'backtest', 'watch', 'intel']);
const CURRENCY_UNIT = { CNY: '元', HKD: '港元', USD: '美元' };

function unitOf(quote) {
  return CURRENCY_UNIT[quote?.currency] || '元';
}
function neutralOverseasMarket() {
  return { regime: { label: '海外', score: 50, reasons: ['未接入海外大盘风向，市场因子按中性处理'] } };
}

export const HELP = `我可以这样帮你：
· 查行情：茅台现在多少钱 / 600519 走势 / 腾讯控股多少钱 / AAPL 行情
· 看情报：今天有什么重要消息 / 宁德时代最近有什么公告
· 看风向：今天市场怎么样 / 半导体板块资金流
· 做分析：分析一下比亚迪 / 茅台该不该买 / 回测 600519
· 管持仓：我的持仓怎么样 / 我的组合风险怎么样 / 记录买入 600519 100股 1400元
· 设提醒：提醒我茅台跌破 1400 元 / 取消自选 002594
· 生成简报：生成今日简报
所有结论仅作研究参考，不构成投资建议。`;

export function detectIntent(text, { hasSymbol = false, sectorCount = 0 } = {}) {
  const t = String(text || '');
  if (!t.trim()) return 'help';
  if (/^(帮助|help|你能做什么|怎么用|使用说明|你好|在吗|嗨|hi|hello)/i.test(t.trim())) return 'help';
  if (/(刷新|更新|采集|抓取).*(情报|新闻|数据)|^(刷新|更新|采集)$/.test(t)) return 'refresh';
  if (/回测|历史验证|策略验证/.test(t)) return 'backtest';
  if (/加入自选|添加自选|加自选|关注一下|移出自选|取消自选|删除自选|从自选/.test(t)) return 'watch';
  if (/(提醒|预警|报警)/.test(t)) return 'alert';
  if (/(简报|早报|日报|盘前|收盘总结)/.test(t)) return 'brief';
  if (/(市场|大盘|行情|指数|情绪).*(怎么样|如何|好吗|如何看)|^(今天|今日).*(怎么样|如何)|市场风向|风向如何/.test(t)) return 'market';
  if (/(大盘|指数|上证|深成指|创业板指|赚钱效应)/.test(t)) return 'market';
  if (/(持仓|仓位|盈亏|收益|账户|组合|资产|成本)/.test(t)) return 'portfolio';
  if (/(新闻|消息|情报|公告|利好|利空|舆情|发生了什么|财报|业绩|研报|分红|回购|增持|减持|中标|重组|证据|时间线)/.test(t)) return 'intel';
  if (/(板块|资金流|风口|轮动|主线)/.test(t)) return 'sector';
  if (!hasSymbol && sectorCount > 0) return 'sector';
  if (!hasSymbol && /(机会|风险)/.test(t) && /(市场|今天|现在|最近)/.test(t)) return 'market';
  if (/(建议|该不该|能不能买|可以买|能买吗|值得买|要不要买|分析一下|走势|后市|怎么看|如何操作|能持有|加仓吗|减仓吗|怎么样|如何)/.test(t)) return 'advice';
  if (/(记录|记账|帮我记)/.test(t) || (/(买入|卖出|加仓|减仓|清仓|建仓|补仓)/.test(t) && (parseQty(t) || /清仓/.test(t)))) return 'trade';
  if (/(价格|股价|多少钱|现价|报价|行情|涨跌)/.test(t)) return 'quote';
  if (hasSymbol) return /(买|卖|仓)/.test(t) ? 'advice' : 'quote';
  return 'search';
}

function parseQty(text) {
  const m = String(text).match(/(\d+(?:\.\d+)?)\s*(股|手)/);
  if (!m) return null;
  return Number(m[1]) * (m[2] === '手' ? 100 : 1);
}

function parsePrice(text) {
  const t = String(text).replace(/(?<!\d)\d{6}(?!\d)/g, ' ');
  const m = t.match(/(\d+(?:\.\d+)?)\s*(?:元|块)/);
  if (m) return Number(m[1]);
  const afterQty = t.match(/(?:股|手)\s*[，,]?\s*(\d+(?:\.\d+)?)/);
  if (afterQty) return Number(afterQty[1]);
  return null;
}

function parseThreshold(text) {
  const t = String(text).replace(/(?<!\d)\d{6}(?!\d)/g, ' ').replace(/(\d+(?:\.\d+)?)\s*(股|手)/g, ' ');
  const m = t.match(/(\d+(?:\.\d+)?)\s*(元|块|%)?/);
  if (!m) return null;
  return { value: Number(m[1]), pct: m[2] === '%' || /%|百分之/.test(text) };
}

function candidates(text) {
  const stop = /帮我|请问|查一下|看看|看一下|现在|最近|近期|今天|今日|明天|目前|怎么样|如何|能不能|该不该|可以|买入|卖出|加仓|减仓|清仓|建仓|补仓|建议|分析|走势|行情|股价|价格|多少钱|市值|市盈率|新闻|消息|情报|公告|利好|利空|持仓|仓位|盈亏|收益|账户|组合|简报|日报|大盘|指数|市场|提醒|跌破|突破|涨到|跌到|设置|板块|概念|资金流|有什么|什么|我的|一下|股票|个股|重要|最新|核心|主要|内容|情况|发生|讨论|关注|值得|跟踪|港元|美元|人民币|元/g;
  return String(text)
    .replace(stop, ' ')
    .split(/[\s,，。？?！!、；;：:（）()]+/)
    .map((s) => s.trim())
    .filter((s) => /^[\u4e00-\u9fa5A-Za-z0-9*]{2,10}$/.test(s))
    .slice(0, 3);
}

async function findSymbols(text, local) {
  let syms = local;
  if (!syms.length && taggerStats().names === 0) {
    try {
      await ensureSecurities();
    } catch {
      // 主数据失败时用远程搜索兜底
    }
    syms = resolveSymbol(text);
  }
  if (!syms.length) {
    for (const m of String(text).matchAll(/(?<![A-Za-z0-9])(\d{1,3}\.[A-Za-z0-9][A-Za-z0-9.\-]*)(?![A-Za-z0-9])/g)) {
      if (isSymbolInput(m[1])) {
        syms.push({ code: m[1], name: '', display: m[1].split('.')[1] });
        break;
      }
    }
  }
  if (!syms.length) {
    for (const cand of candidates(text)) {
      try {
        const rows = await searchRemote(cand, 6);
        const hit = rows.find((r) => /AStock|Index|Fund|UsStock|HK/i.test(r.classify || ''));
        if (!hit || !hit.secid) continue;
        const matched =
          String(hit.code).toUpperCase() === String(cand).toUpperCase() ||
          (hit.name && (hit.name.includes(cand) || cand.includes(hit.name)));
        if (!matched) continue;
        syms.push({ code: canonicalizeSearchHit(hit) || hit.secid, name: hit.name, display: hit.code });
        break;
      } catch {
        // 忽略单个候选失败
      }
    }
  }
  const seen = new Set();
  return syms.filter((s) => (seen.has(s.code) ? false : (seen.add(s.code), true)));
}

function fmt(v, d = 2) {
  return Number.isFinite(v) ? v.toFixed(d) : '—';
}

function quoteLine(q) {
  const amountUnit = q.currency === 'HKD' ? '亿港元' : q.currency === 'USD' ? '亿美元' : '亿';
  return `【${q.name || ''} ${q.displayCode || q.code}】${fmt(q.price)} ${unitOf(q)}，${fmtPct(q.changePct)}（${q.change > 0 ? '+' : ''}${fmt(q.change)}）｜今开 ${fmt(q.open)} / 最高 ${fmt(q.high)} / 最低 ${fmt(q.low)}｜成交 ${fmt((q.amount || 0) / 1e8, 2)} ${amountUnit}｜换手 ${fmt(q.turnover)}%｜量比 ${fmt(q.volumeRatio)}`;
}

function intentLabel(intent) {
  return {
    quote: '行情查询', advice: '个股分析', intel: '情报检索', market: '大盘风向', sector: '板块资金',
    portfolio: '持仓诊断', brief: '每日简报', backtest: '策略回测', watch: '自选管理', alert: '提醒设置',
    trade: '交易记账', refresh: '数据刷新', search: '情报搜索', help: '使用帮助',
  }[intent] || intent;
}

export async function ask(question, { useLLM = true } = {}) {
  const t0 = Date.now();
  const text = String(question || '').trim();
  const localSymbols = resolveSymbol(text);
  const sectorHits = matchSectors(text);
  const intent = detectIntent(text, { hasSymbol: localSymbols.length > 0, sectorCount: sectorHits.length });
  let symbols = localSymbols;
  if (!symbols.length && NEED_SYMBOL.has(intent)) {
    const skipRemote = intent === 'intel' && sectorHits.length > 0;
    if (!skipRemote) symbols = await findSymbols(text, symbols);
  }

  const base = { query: text, intent, intentLabel: intentLabel(intent) };
  const out = await route(intent, { text, symbols, sectorHits });
  const result = { ...base, ...out, latencyMs: Date.now() - t0, disclaimer: '以上为公开数据与规则化分析结果，不构成投资建议。' };

  if (useLLM && ['advice', 'intel', 'market', 'sector', 'portfolio', 'brief', 'backtest'].includes(intent)) {
    const comment = await llmComment(text, result);
    if (comment?.text) {
      result.commentary = comment.text;
      result.commentaryGuard = 'passed';
      result.commentaryTools = (comment.calls || []).map((c) => c.name);
    } else if (comment) {
      result.commentaryGuard = 'rejected';
      result.commentaryGuardReason = comment.guard?.reason || null;
      result.commentaryTools = (comment.calls || []).map((c) => c.name);
    }
  }
  return result;
}

async function route(intent, ctx) {
  switch (intent) {
    case 'help':
      return { answer: HELP, data: {}, cards: [], suggestions: ['今天市场怎么样', '茅台现在多少钱', '生成今日简报'] };
    case 'quote':
      return quoteAnswer(ctx);
    case 'advice':
      return adviceAnswer(ctx);
    case 'intel':
      return intelAnswer(ctx);
    case 'market':
    case 'sector':
      return marketAnswer(ctx, intent);
    case 'portfolio':
      return portfolioAnswer(ctx);
    case 'brief':
      return briefAnswer(ctx);
    case 'backtest':
      return backtestAnswer(ctx);
    case 'watch':
      return watchAnswer(ctx);
    case 'alert':
      return alertAnswer(ctx);
    case 'trade':
      return tradeAnswer(ctx);
    case 'refresh':
      return refreshAnswer(ctx);
    default:
      return searchAnswer(ctx);
  }
}

async function quoteAnswer({ symbols }) {
  if (!symbols.length) return { answer: '请告诉我要查的股票代码或名称，例如「茅台现在多少钱」。', data: {}, cards: [], suggestions: ['茅台现在多少钱', '600519 走势'] };
  const sym = symbols[0];
  const q = await getQuote(sym.code);
  if (!q || !q.price) return { answer: `没有取到 ${sym.name || sym.code} 的行情，请确认代码或稍后重试。`, data: {}, cards: [], suggestions: [] };
  const canonical = q.symbol || sym.code;
  const { data: kline } = await getKlineCached(canonical, { limit: 160 });
  const sig = technicalSignal(kline, q);
  const sum = intelSummary(canonical, 7);
  const ev = evidenceChain(canonical, 14, { limit: 5 });
  const lines = [quoteLine(q)];
  if (sig.available) {
    const shown = sig.score >= 50 ? (sig.signals || []) : [...(sig.negativeSignals || []), ...(sig.signals || [])];
    lines.push(`技术评分 ${sig.score}（${sig.label}）：${shown.slice(0, 3).join('；') || '暂无明确信号'}`);
  }
  lines.push(sum.count ? `近7日情报 ${sum.count} 条，情绪${sentimentLabel(sum.sentiment)}。` : '近7日未匹配到个股情报。');
  if (ev.count) lines.push(`证据链覆盖 ${ev.coverage?.from} ~ ${ev.coverage?.to}，${ev.sentimentLabel}。`);
  return {
    answer: lines.join('\n'),
    data: { quote: q, technical: { score: sig.score, label: sig.label, signals: sig.signals, levels: sig.levels }, intel: { count: sum.count, sentiment: sum.sentiment }, evidence: ev },
    cards: (ev.top.length ? ev.top : sum.top || []).slice(0, 3).map(intelCard),
    suggestions: [`分析一下${q.name}`, `${q.name}最近有什么消息`, '我的持仓怎么样'],
  };
}

async function adviceAnswer({ symbols }) {
  if (!symbols.length) return { answer: '请告诉我要分析的股票，例如「分析一下比亚迪」或「茅台该不该买」。', data: {}, cards: [], suggestions: ['分析一下比亚迪', '茅台该不该买'] };
  const sym = symbols[0];
  const q = await getQuote(sym.code);
  if (!q || !q.price) return { answer: `未取到 ${sym.name || sym.code} 的行情，无法分析。`, data: {}, cards: [], suggestions: [] };
  const canonical = q.symbol || sym.code;
  const { data: kline } = await getKlineCached(canonical, { limit: 260 });
  if (!kline.length) return { answer: `${q.name} 缺少足够的历史行情，暂时无法计算技术信号。`, data: { quote: q }, cards: [], suggestions: [] };
  const [summary, market, portfolio] = await Promise.all([Promise.resolve(intelSummary(canonical, 7)), getMarketState(), portfolioSummary()]);
  const position = portfolio.positions.find((p) => p.code === canonical) || null;
  const evidence = evidenceChain(canonical, 30, { limit: 10 });
  const advice = buildAdvice({
    code: canonical,
    name: q.name,
    quote: q,
    kline,
    summary,
    market: isAShareSymbol(canonical) ? market : neutralOverseasMarket(),
    position,
    portfolioWarnings: portfolio.warnings,
    currency: q.currency || 'CNY',
  });
  advice.evidence = evidence;
  const unit = unitOf(q);
  const lines = [
    quoteLine(q),
    `综合 ${advice.composite} 分（技术 ${advice.scores.technical} / 情报 ${advice.scores.intel} / 市场 ${advice.scores.market}），置信度 ${advice.confidence}%。`,
    `结论：${advice.verdict.label}｜参考动作：${advice.verdict.action}`,
    '理由：',
    ...advice.reasons.map((r) => `· ${r}`),
  ];
  if (advice.technical?.levels?.stopRef) {
    const lv = advice.technical.levels;
    lines.push(`关键价位：支撑 ${lv.support ?? '—'}，压力 ${lv.resistance ?? '—'}，止损参考 ${lv.stopRef} ${unit}。`);
  }
  if (evidence.count) {
    lines.push(`证据链：近30日 ${evidence.count} 条情报，${evidence.sentimentLabel}；关键事件 ${evidence.keyEvents.slice(0, 2).map((e) => `${e.title}（${e.source}）`).join('；')}。`);
  }
  if (advice.risks.length) lines.push(`风险：${advice.risks.join('；')}。`);
  lines.push(advice.invalidation);
  const cards = (evidence.top.length ? evidence.top : summary.top || []).slice(0, 4).map(intelCard);
  return {
    answer: lines.join('\n'),
    data: advice,
    cards,
    suggestions: [`${q.name}最近有什么消息`, '今天市场怎么样', '我的持仓怎么样'],
  };
}

async function intelAnswer({ symbols, sectorHits }) {
  if (symbols.length) {
    const sym = symbols[0];
    const quote = await getQuote(sym.code);
    const canonical = quote?.symbol || sym.code;
    const [rows, summary] = await Promise.all([Promise.resolve(intelForSymbol(canonical, 14, 15)), Promise.resolve(intelSummary(canonical, 7))]);
    const evidence = evidenceChain(canonical, 14, { limit: 12 });
    const name = quote?.name || sym.name || sym.code;
    if (!rows.length) {
      const coverage = isAShareSymbol(canonical)
        ? 'A 股新闻会自动做实体识别'
        : '港美股新闻已覆盖常见公司（腾讯、阿里、苹果、英伟达、特斯拉等），未收录的公司不会打标';
      return {
        answer: `近14日没有检索到 ${name} 的相关情报。${coverage}。可以试试「刷新情报」或换用其他关键词。`,
        data: { count: 0, evidence },
        cards: [],
        suggestions: ['今天有什么重要消息', '刷新情报'],
      };
    }
    const lines = [
      `${name}（${quote?.displayCode || sym.code}）近14日情报 ${rows.length} 条；近7日情绪${sentimentLabel(summary.sentiment)}（偏多 ${summary.positive} 条 / 偏空 ${summary.negative} 条）。`,
      ...rows.slice(0, 8).map((r, i) => `${i + 1}. [${r.importance.toFixed(2)}] ${r.title}（${r.source}，${r.publishedAt}）`),
    ];
    if (evidence.count) lines.push(`证据覆盖 ${evidence.coverage?.from} 至 ${evidence.coverage?.to}，关键事件 ${evidence.keyEvents.length} 个。`);
    return {
      answer: lines.join('\n'),
      data: { summary, rows: rows.slice(0, 15), evidence },
      cards: (evidence.top.length ? evidence.top : rows).slice(0, 8).map(intelCard),
      suggestions: [`分析一下${name}`, '今天市场怎么样'],
    };
  }
  if (sectorHits?.length) {
    const sector = sectorHits[0];
    const ev = searchEvidence({ sector, days: 14, limit: 12 });
    if (ev.items.length) {
      const lines = [`${sector} 方向近14日证据 ${ev.items.length} 条：`];
      for (const [i, r] of ev.items.slice(0, 8).entries()) {
        lines.push(`${i + 1}. [${r.importance.toFixed(2)}] ${r.title}（${r.source}，${r.publishedAt}）`);
      }
      return { answer: lines.join('\n'), data: ev, cards: ev.items.slice(0, 6).map(intelCard), suggestions: ['今天市场怎么样', '生成今日简报'] };
    }
  }
  const digest = marketDigest({ hours: 24, limit: 12 });
  const lines = [`近24小时共 ${digest.count} 条情报，整体情绪${sentimentLabel(digest.sentiment)}。`];
  if (digest.tags.length) lines.push(`高频标签：${digest.tags.slice(0, 6).map((x) => `${x.name}(${x.count})`).join('、')}`);
  for (const [i, r] of digest.top.slice(0, 8).entries()) lines.push(`${i + 1}. [${r.importance.toFixed(2)}] ${r.title}（${r.source}，${r.publishedAt}）`);
  return { answer: lines.join('\n'), data: digest, cards: digest.top.slice(0, 8).map(intelCard), suggestions: ['今天市场怎么样', '半导体板块资金流', '生成今日简报'] };
}

async function marketAnswer({ sectorHits }, intent) {
  const market = await getMarketState();
  const idx = (market.indices || []).map((i) => `${i.name} ${fmt(i.price)}（${fmtPct(i.changePct)}）`).join('｜');
  const lines = [`市场状态：${market.regime?.label}（${market.regime?.score} 分）`, idx];
  if (market.breadth) {
    const med = Number.isFinite(market.breadth.medianPct) ? `，中位数 ${fmtPct(market.breadth.medianPct)}` : '';
    const limits = Number.isFinite(market.breadth.limitUp) ? `，涨停 ${market.breadth.limitUp}、跌停 ${market.breadth.limitDown}` : '';
    lines.push(`涨跌家数 ${market.breadth.up} / ${market.breadth.down}${limits}${med}。`);
  }
  if (market.regime?.reasons?.length) lines.push(`判断依据：${market.regime.reasons.join('；')}。`);
  const inflow = market.sectors?.inflow || [];
  const outflow = market.sectors?.outflow || [];
  if (inflow.length) lines.push(`主力净流入：${inflow.slice(0, 5).map((s) => `${s.name} ${fmt(s.mainNetInflow / 1e8, 1)}亿`).join('、')}。`);
  if (outflow.length) lines.push(`主力净流出：${outflow.slice(0, 5).map((s) => `${s.name} ${fmt(s.mainNetInflow / 1e8, 1)}亿`).join('、')}。`);
  if (!inflow.length && market.sectors?.perfTop?.length) {
    lines.push(`行业领涨：${market.sectors.perfTop.slice(0, 5).map((s) => `${s.name} ${fmtPct(s.changePct)}`).join('、')}。`);
    lines.push(`行业领跌：${market.sectors.perfBottom.slice(0, 5).map((s) => `${s.name} ${fmtPct(s.changePct)}`).join('、')}。`);
    if (market.sectors.note) lines.push(market.sectors.note);
  }
  if (sectorHits.length) lines.push(`与你提到的方向相关：${sectorHits.join('、')}。`);
  const suggestions = ['今天有什么重要消息', '我的持仓怎么样', '生成今日简报'];
  return { answer: lines.join('\n'), data: market, cards: (market.topIntel || []).slice(0, 5).map(intelCard), suggestions };
}

async function portfolioAnswer() {
  const p = await portfolioSummary();
  if (!p.positions.length) {
    return {
      answer: '当前还没有持仓记录。可以用自然语言记账，例如「记录买入 600519 100股 1400元」，之后我就能计算盈亏与集中度。',
      data: p,
      cards: [],
      suggestions: ['记录买入 600519 100股 1400元', '今天市场怎么样'],
    };
  }
  const [signals, risk] = await Promise.all([
    mapLimit(p.positions.slice(0, 8), 3, async (pos) => {
      try {
        const { data: k } = await getKlineCached(pos.code, { limit: 160 });
        const s = technicalSignal(k, pos);
        return { code: pos.code, score: s.score, label: s.label, stopRef: s.levels?.stopRef };
      } catch {
        return { code: pos.code, score: null };
      }
    }),
    portfolioRisk(p),
  ]);
  const sigMap = new Map(signals.filter((s) => s && !s.error).map((s) => [s.code, s]));
  const lines = [
    `持仓市值 ${fmt(p.totals.marketValue)} 元，浮动盈亏 ${fmt(p.totals.unrealized)} 元（${fmtPct(p.totals.totalPnlPct)}），已实现盈亏 ${fmt(p.totals.realized)} 元，今日盈亏 ${fmt(p.totals.dayPnl)} 元。`,
  ];
  if (p.totals.mixedCurrency && p.totals.fx) {
    const parts = [];
    if (p.totals.fx.rates?.USD) parts.push(`USD/CNH ${fmt(p.totals.fx.rates.USD, 4)}`);
    if (p.totals.fx.rates?.HKD) parts.push(`HKD/CNH ${fmt(p.totals.fx.rates.HKD, 4)}`);
    lines.push(`多币种持仓已按当前汇率折算为人民币${parts.length ? `（${parts.join('，')}）` : ''}。`);
  }
  for (const pos of p.positions) {
    const s = sigMap.get(pos.code);
    const unit = CURRENCY_UNIT[pos.currency] || '元';
    lines.push(`· ${pos.name}（${pos.displayCode || pos.code}）${pos.qty} 股｜现价 ${fmt(pos.price)} ${unit}｜浮盈亏 ${fmtPct(pos.pnlPct)}｜权重 ${fmt(p.allocation.find((a) => a.code === pos.code)?.weight, 1)}%${s?.score != null ? `｜技术 ${s.score}（${s.label}）` : ''}`);
  }
  if (risk.available) {
    lines.push(`组合风险：年化波动 ${risk.metrics.volatility}%，最大回撤 ${risk.metrics.maxDrawdown}%，夏普 ${risk.metrics.sharpe ?? '—'}，沪深300 Beta ${risk.metrics.beta ?? '—'}，分散度 ${risk.metrics.diversificationScore}/100。`);
  } else if (risk.reason) {
    lines.push(`组合风险：${risk.reason}。`);
  }
  if (p.warnings.length) lines.push(`风险提示：${p.warnings.join('；')}。`);
  if (risk.warnings?.length) lines.push(`组合提示：${risk.warnings.join('；')}。`);
  lines.push('需要逐个分析时，可以直接问「分析一下某只持仓」。');
  return {
    answer: lines.join('\n'),
    data: { ...p, signals, risk },
    cards: [],
    suggestions: p.positions.slice(0, 3).map((x) => `分析一下${x.name}`),
  };
}

async function briefAnswer() {
  const brief = await generateBrief({ force: true });
  const lines = [`【${brief.date} 理财情报日报】`, brief.summary];
  if (brief.actions?.do?.length) lines.push(`值得跟踪：${brief.actions.do.join('；')}。`);
  if (brief.actions?.dont?.length) lines.push(`暂时回避：${brief.actions.dont.join('；')}。`);
  if (brief.actions?.risk?.length) lines.push(`持仓风险：${brief.actions.risk.join('；')}。`);
  return { answer: lines.join('\n'), data: brief, cards: (brief.intel?.top || []).slice(0, 6).map(intelCard), suggestions: ['我的持仓怎么样', '今天有什么重要消息', '半导体板块资金流'] };
}

async function backtestAnswer({ symbols }) {
  if (!symbols.length) return { answer: '请告诉我要回测的股票，例如「回测 600519」。', data: {}, cards: [], suggestions: ['回测 600519'] };
  const sym = symbols[0];
  const q = await getQuote(sym.code);
  const canonical = q?.symbol || sym.code;
  const { data: kline } = await getKlineCached(canonical, { limit: 500 });
  const bt = backtestSignal(kline);
  if (!bt.available) return { answer: bt.message, data: bt, cards: [], suggestions: [] };
  const lines = [
    `${q?.name || sym.name || sym.code} 回测（${bt.period.from} ~ ${bt.period.to}，${bt.period.days} 个交易日）：`,
    `策略收益 ${bt.totalReturn}%，同期买入持有 ${bt.benchmarkReturn}%，超额 ${bt.excessReturn}%。`,
    `年化 ${bt.annualized}%，最大回撤 ${bt.maxDrawdown}%，交易 ${bt.trades} 次，胜率 ${bt.winRate ?? '—'}%，单次平均 ${bt.avgTrade ?? '—'}%。`,
    bt.note,
  ];
  return { answer: lines.join('\n'), data: bt, cards: [], suggestions: [`分析一下${q?.name || ''}`, '今天市场怎么样'] };
}

async function watchAnswer({ text, symbols }) {
  if (!symbols.length) return { answer: '请告诉我要加入或移除的股票，例如「把宁德时代加入自选」。', data: {}, cards: [], suggestions: [] };
  const sym = symbols[0];
  const q = await getQuote(sym.code);
  const canonical = q?.symbol || sym.code;
  const display = q?.displayCode || displayCode(canonical);
  const name = q?.name || sym.name || sym.code;
  if (/取消|删除|移除|移出/.test(text)) {
    const n = removeWatch(canonical) + removeWatch(sym.code);
    return { answer: n ? `已把 ${name}（${display}）移出自选。` : `${name} 本来就不在自选里。`, data: { code: canonical, removed: Boolean(n) }, cards: [], suggestions: ['查看自选'] };
  }
  addWatch(canonical, name, '自然语言添加');
  return { answer: `已把 ${name}（${display}）加入自选，会持续采集它的公告与新闻。`, data: { code: canonical, added: true }, cards: [], suggestions: [`分析一下${name}`, `${name}最近有什么消息`] };
}

async function alertAnswer({ text, symbols }) {
  if (!symbols.length) return { answer: '请告诉我提醒的股票与价位，例如「提醒我茅台跌破1400元」。', data: {}, cards: [], suggestions: ['提醒我茅台跌破1400元'] };
  const sym = symbols[0];
  const q = await getQuote(sym.code);
  const canonical = q?.symbol || sym.code;
  const display = q?.displayCode || displayCode(canonical);
  const unit = unitOf(q);
  const name = q?.name || sym.name || sym.code;
  const th = parseThreshold(text);
  if (!th) return { answer: `我还没识别到提醒价位，请补充，例如「${name} 跌破 1400 ${unit}」。`, data: {}, cards: [], suggestions: [`${name}跌破1400${unit}`] };
  let type;
  if (/跌幅超过|跌幅达到/.test(text)) type = 'pct_below';
  else if (/涨幅超过|涨幅达到/.test(text)) type = 'pct_above';
  else if (/跌破|低于|跌到|下破/.test(text)) type = 'price_below';
  else if (/突破|高于|涨到|超过|上破/.test(text)) type = 'price_above';
  else type = th.pct ? (/(跌|下)/.test(text) ? 'pct_below' : 'pct_above') : /(跌|下)/.test(text) ? 'price_below' : 'price_above';
  if ((type.startsWith('pct')) !== th.pct) {
    return { answer: `百分比提醒请写成「涨幅超过5%」或「跌幅超过3%」；价格提醒请写「跌破1400${unit}」。`, data: {}, cards: [], suggestions: [`${name}跌破1400${unit}`] };
  }
  const alert = addAlert({ code: canonical, name, type, threshold: th.value, note: '自然语言创建' });
  return {
    answer: `已设置提醒：${name}（${display}）${alertLabel(alert)}。触发后会在提醒列表中标记，自选页可查看。`,
    data: alert,
    cards: [],
    suggestions: ['查看提醒', '我的持仓怎么样'],
  };
}

async function tradeAnswer({ text, symbols }) {
  if (!symbols.length) return { answer: '请告诉我要记录的股票，例如「记录买入 600519 100股 1400元」。', data: {}, cards: [], suggestions: ['记录买入 600519 100股 1400元'] };
  const sym = symbols[0];
  const q = await getQuote(sym.code);
  const name = q?.name || sym.name || sym.code;
  const side = /卖出|减仓|清仓/.test(text) ? 'sell' : 'buy';
  const canonical = q?.symbol || sym.code;
  const display = q?.displayCode || displayCode(canonical);
  const unit = unitOf(q);
  const positions = computePositions(listTrades(1000));
  const pos = positions.find((p) => p.code === canonical && p.qty > 0) || null;
  let qty = parseQty(text);
  if (!qty && /清仓/.test(text) && pos) qty = pos.qty;
  if (!qty) {
    return {
      answer: `已识别到${side === 'buy' ? '买入' : '卖出'} ${name}，但缺少股数。请补充，例如「记录${side === 'buy' ? '买入' : '卖出'} ${display} 100股 1400${unit}」。`,
      data: { code: canonical, name },
      cards: [],
      suggestions: [`记录${side === 'buy' ? '买入' : '卖出'} ${display} 100股${q?.price ? ` ${q.price}${unit}` : ''}`],
    };
  }
  if (side === 'sell' && (!pos || qty > pos.qty)) {
    return {
      answer: `卖出数量 ${qty} 股超过当前持仓 ${pos?.qty || 0} 股，未记录。`,
      data: { code: canonical, holding: pos?.qty || 0 },
      cards: [],
      suggestions: ['我的持仓怎么样'],
    };
  }
  const price = parsePrice(text) ?? q?.price;
  if (!price) return { answer: `没有识别到成交价，也没有取到现价。请写成「记录${side === 'buy' ? '买入' : '卖出'} ${display} ${qty}股 1400${unit}」。`, data: {}, cards: [], suggestions: [] };
  const fee = Number((text.match(/(?:手续费|佣金)\s*(\d+(?:\.\d+)?)\s*(?:元|港元|美元|块)?/) || [])[1] || 0);
  const tradeDate = bjDate();
  addTrade({ code: canonical, name, side, price, qty, fee, tradeDate, note: '自然语言记录' });
  const after = computePositions(listTrades(1000)).find((p) => p.code === canonical);
  return {
    answer: `已记录：${side === 'buy' ? '买入' : '卖出'} ${name}（${display}）${qty} 股，成交价 ${price} ${unit}${fee ? `，手续费 ${fee} ${unit}` : ''}，日期 ${tradeDate}。${after ? `当前持仓 ${after.qty} 股，平均成本 ${after.avgCost.toFixed(2)} ${unit}。` : ''}`,
    data: { code: canonical, displayCode: display, currency: q?.currency || currencyOfSymbol(canonical), name, side, qty, price, fee, tradeDate, position: after || null },
    cards: [],
    suggestions: ['我的持仓怎么样', `分析一下${name}`],
  };
}

async function refreshAnswer() {
  const [intel, market] = await Promise.all([collectIntel({ reason: 'chat' }), collectMarket()]);
  return {
    answer: `刷新完成：本次抓取 ${intel.fetched ?? 0} 条，入库 ${intel.inserted ?? 0} 条新情报${intel.errors?.length ? `，${intel.errors.length} 个来源异常` : ''}；市场快照${market.ok ? '已更新' : '更新失败'}。`,
    data: { intel, market: { ok: market.ok, error: market.error || null } },
    cards: [],
    suggestions: ['今天有什么重要消息', '今天市场怎么样'],
  };
}

async function searchAnswer({ text }) {
  const cleaned = candidates(text)[0] || text;
  const rows = queryIntel({ q: cleaned, limit: 10 });
  if (rows.length) {
    const lines = [`与「${cleaned}」相关的最近情报 ${rows.length} 条：`, ...rows.map((r, i) => `${i + 1}. [${r.importance.toFixed(2)}] ${r.title}（${r.source}，${r.publishedAt}）`)];
    return { answer: lines.join('\n'), data: { rows }, cards: rows.slice(0, 8).map(intelCard), suggestions: ['今天市场怎么样', '我的持仓怎么样', HELP.split('\n')[1]] };
  }
  const local = searchSecuritiesLocal(cleaned, 5);
  if (local.length) {
    return {
      answer: `没有找到相关情报，但股票列表里匹配到：${local.map((s) => `${s.name}(${s.code})`).join('、')}。你可以问「${local[0].name}现在多少钱」。`,
      data: { securities: local },
      cards: [],
      suggestions: [`${local[0].name}现在多少钱`, `分析一下${local[0].name}`],
    };
  }
  return { answer: `没有理解你的问题。${HELP}`, data: {}, cards: [], suggestions: ['今天市场怎么样', '茅台现在多少钱', '我的持仓怎么样'] };
}

function intelCard(r) {
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    source: r.source,
    url: r.url,
    publishedAt: r.publishedAt,
    importance: r.importance,
    sentiment: r.sentiment,
    symbols: r.symbols,
  };
}

async function llmComment(question, result) {
  const data = result.data || {};
  let compact = '';
  if (result.intent === 'advice') {
    compact = JSON.stringify({
      code: data.code, name: data.name, price: data.price, changePct: data.changePct,
      composite: data.composite, confidence: data.confidence, verdict: data.verdict, scores: data.scores,
      reasons: data.reasons, risks: data.risks, levels: data.technical?.levels, invalidation: data.invalidation,
      intel: data.intelligence, position: data.positionPlan,
    }).slice(0, 6000);
  } else if (result.intent === 'brief') {
    compact = JSON.stringify({
      summary: data.summary,
      regime: data.market?.regime,
      intel: data.intel?.top?.slice(0, 5),
      opportunities: data.watchlist?.opportunities,
      portfolio: data.portfolio,
      actions: data.actions,
    }).slice(0, 6000);
  } else {
    compact = JSON.stringify({ answer: result.answer, data: { regime: data.regime, indices: data.indices, breadth: data.breadth, sectors: data.sectors, summary: data.summary, top: data.top?.slice?.(0, 6) } }).slice(0, 6000);
  }
  const messages = [
    {
      role: 'system',
      content:
        '你是严谨的中文理财情报助手。只能使用用户消息中给出的数据与只读工具返回的数据，不得编造任何数字、事件或来源；不得建议下单、不得修改账本、不得声称执行了交易。可以调用只读工具补充上下文，但最终只做解读。用 3-6 句中文给出解读，指出数据之间的矛盾或不确定性，并提醒这是研究参考而非投资建议。不要重复提问。所有数字必须能在数据或工具结果中找到。',
    },
    { role: 'user', content: `用户问题：${question}\n\n已计算的结构化结果：\n${compact}` },
  ];
  let out = null;
  let calls = [];
  let toolResults = [];
  try {
    const withTools = await llmChatWithTools(messages, {
      tools: LLM_TOOL_DEFS,
      allowedTools: LLM_TOOL_NAMES,
      toolHandler: runLlmTool,
      maxTokens: 600,
    });
    if (withTools?.content) {
      out = withTools.content;
      calls = withTools.calls || [];
      toolResults = withTools.toolResults || [];
    }
  } catch {
    // 工具调用失败时回退普通解读
  }
  if (!out) out = await llmChat(messages, { maxTokens: 500 });
  if (!out) return null;
  const guard = checkFactConsistency(out, {
    data: result.data,
    answer: result.answer,
    cards: result.cards,
    toolResults,
  });
  return { text: guard.ok ? out : null, guard, calls };
}
