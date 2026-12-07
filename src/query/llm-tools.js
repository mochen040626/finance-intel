import { getKlineCached, getQuotes } from '../services.js';
import { isSymbolInput } from '../symbols.js';
import { evidenceChain, searchEvidence } from '../intel/evidence.js';
import { getMarketState } from '../analysis/market.js';
import { portfolioSummary } from '../analysis/portfolio.js';
import { portfolioRisk } from '../analysis/risk.js';
import { backtestSignal } from '../analysis/backtest.js';

function symbolOf(value) {
  if (!isSymbolInput(value)) throw new Error('symbol 格式无效（示例：600519 / 00700 / 105.AAPL）');
  return String(value);
}

export const LLM_TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'get_quote',
      description: '读取实时行情。只读。',
      parameters: {
        type: 'object',
        properties: { symbols: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 10 } },
        required: ['symbols'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_kline',
      description: '读取日 K 线近 30 根与区间统计。只读。',
      parameters: {
        type: 'object',
        properties: { symbol: { type: 'string' }, limit: { type: 'number', default: 120, minimum: 30, maximum: 300 } },
        required: ['symbol'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_intel',
      description: '检索本地情报库；可按标的或关键词。只读。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          symbol: { type: 'string' },
          days: { type: 'number', default: 30, minimum: 1, maximum: 180 },
          limit: { type: 'number', default: 8, minimum: 1, maximum: 20 },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_evidence',
      description: '读取标的证据链：情绪、关键事件、引用、事件图谱。只读。',
      parameters: {
        type: 'object',
        properties: {
          symbol: { type: 'string' },
          days: { type: 'number', default: 30, minimum: 1, maximum: 180 },
          query: { type: 'string' },
          limit: { type: 'number', default: 8, minimum: 1, maximum: 20 },
        },
        required: ['symbol'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_market',
      description: '读取市场风向、指数、宽度与板块。只读。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_portfolio',
      description: '读取本地持仓账本与风险提示。只读。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_portfolio_risk',
      description: '读取组合风险指标与相关性。只读。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_backtest',
      description: '用当前技术评分规则回测标的。只读。',
      parameters: {
        type: 'object',
        properties: { symbol: { type: 'string' }, days: { type: 'number', default: 500, minimum: 120, maximum: 800 } },
        required: ['symbol'],
      },
    },
  },
];

export const LLM_TOOL_NAMES = LLM_TOOL_DEFS.map((t) => t.function.name);

export async function runLlmTool(name, args = {}) {
  switch (name) {
    case 'get_quote': {
      const symbols = (Array.isArray(args.symbols) ? args.symbols : []).slice(0, 10).map(symbolOf);
      if (!symbols.length) throw new Error('symbols 不能为空');
      const map = await getQuotes(symbols);
      return {
        quotes: symbols
          .map((s) => map.get(s))
          .filter(Boolean)
          .map((q) => ({
            symbol: q.symbol,
            name: q.name,
            price: q.price,
            changePct: q.changePct,
            currency: q.currency,
            updatedAt: q.cached ? 'cache' : 'live',
          })),
      };
    }
    case 'get_kline': {
      const symbol = symbolOf(args.symbol);
      const limit = Math.min(300, Math.max(30, Number(args.limit) || 120));
      const { data } = await getKlineCached(symbol, { limit });
      const tail = data.slice(-30);
      const closes = tail.map((d) => d.close);
      return {
        symbol,
        last: tail[tail.length - 1] || null,
        high30: closes.length ? Math.max(...closes) : null,
        low30: closes.length ? Math.min(...closes) : null,
        bars: tail.map((d) => ({ date: d.date, close: d.close, pct: d.pct })),
      };
    }
    case 'search_intel': {
      const days = Number(args.days) || 30;
      const limit = Number(args.limit) || 8;
      if (args.symbol && isSymbolInput(args.symbol)) {
        const ev = evidenceChain(args.symbol, days, { query: args.query || null, limit });
        return {
          symbol: args.symbol,
          count: ev.count,
          sentimentLabel: ev.sentimentLabel,
          items: ev.top.slice(0, limit).map((r) => ({ title: r.title, source: r.source, url: r.url, publishedAt: r.publishedAt, importance: r.importance, relevance: r.relevance })),
        };
      }
      const res = searchEvidence({ query: String(args.query || ''), days, limit });
      return {
        query: res.query,
        count: res.count,
        items: res.items.slice(0, limit).map((r) => ({ title: r.title, source: r.source, url: r.url, publishedAt: r.publishedAt, importance: r.importance, relevance: r.relevance })),
      };
    }
    case 'get_evidence': {
      const symbol = symbolOf(args.symbol);
      const ev = evidenceChain(symbol, Number(args.days) || 30, { query: args.query || null, limit: Number(args.limit) || 8 });
      return {
        symbol,
        count: ev.count,
        sentiment: ev.sentiment,
        sentimentLabel: ev.sentimentLabel,
        positive: ev.positive,
        negative: ev.negative,
        coverage: ev.coverage,
        keyEvents: ev.keyEvents.slice(0, 5),
        citations: ev.citations.slice(0, 6),
        eventChains: (ev.graph?.eventChains || []).slice(0, 5).map((c) => ({ event: c.event, count: c.count, titles: c.items.map((i) => i.title) })),
      };
    }
    case 'get_market': {
      const m = await getMarketState();
      return {
        regime: m.regime,
        indices: (m.indices || []).map((i) => ({ name: i.name, price: i.price, changePct: i.changePct })),
        breadth: m.breadth,
        sectors: {
          inflow: (m.sectors?.inflow || []).slice(0, 5),
          outflow: (m.sectors?.outflow || []).slice(0, 5),
          perfTop: (m.sectors?.perfTop || []).slice(0, 5),
          perfBottom: (m.sectors?.perfBottom || []).slice(0, 5),
          note: m.sectors?.note,
        },
        newsSentiment: m.newsSentiment,
        topIntel: (m.topIntel || []).slice(0, 5).map((r) => ({ title: r.title, source: r.source, url: r.url, importance: r.importance })),
      };
    }
    case 'get_portfolio': {
      const p = await portfolioSummary();
      return {
        totals: p.totals,
        positions: p.positions.slice(0, 10).map((x) => ({
          code: x.code,
          name: x.name,
          qty: x.qty,
          price: x.price,
          currency: x.currency,
          pnlPct: x.pnlPct,
          weight: p.allocation.find((a) => a.code === x.code)?.weight,
        })),
        warnings: p.warnings,
      };
    }
    case 'get_portfolio_risk': {
      const p = await portfolioSummary();
      const risk = await portfolioRisk(p);
      return {
        available: risk.available,
        reason: risk.reason,
        metrics: risk.metrics,
        allocations: risk.allocations,
        warnings: risk.warnings,
      };
    }
    case 'get_backtest': {
      const symbol = symbolOf(args.symbol);
      const days = Math.min(800, Math.max(120, Number(args.days) || 500));
      const { data } = await getKlineCached(symbol, { limit: days });
      return backtestSignal(data);
    }
    default:
      throw new Error(`未知只读工具 ${name}`);
  }
}
