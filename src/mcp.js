#!/usr/bin/env node
// 零依赖 MCP stdio Server：默认只读；MCP_WRITE=1 时提供需二次确认的写工具，所有写操作落审计表。
import crypto from 'node:crypto';
import readline from 'node:readline';
import { config } from './config.js';
import { db, findSecurityByCode, searchSecuritiesLocal } from './db.js';
import { searchRemote } from './sources/eastmoney.js';
import { canonicalizeSearchHit, currencyOfSymbol, isSymbolInput, resolveSymbol } from './symbols.js';
import { getQuotes, getKlineCached } from './services.js';
import { stockBundle } from './analysis/bundle.js';
import { getMarketState } from './analysis/market.js';
import { addTrade, computePositions, listTrades, portfolioSummary } from './analysis/portfolio.js';
import { portfolioRisk } from './analysis/risk.js';
import { backtestSignal } from './analysis/backtest.js';
import { addAlert } from './analysis/alerts.js';
import { addWatch, watchlistWithSignals } from './analysis/watch.js';
import { listAudit, recordAudit } from './analysis/audit.js';
import { buildToolPolicy, isToolAllowed } from './mcp-policy.js';
import { evidenceChain, searchEvidence } from './intel/evidence.js';
import { listParsedFilings } from './intel/filings-store.js';
import { intelTimeline } from './intel/store.js';
import { bjDate } from './utils.js';

const VERSION = '0.7.0';
const SERVER_NAME = 'finance-intel';
let clientName = 'unknown';
const READ_TOOLS = [
  {
    name: 'get_quote',
    description: '获取 A 股/ETF/指数/港股/美股实时行情。symbols 支持 600519、00700、116.00700、105.AAPL 或经 search_securities 得到的 symbol。',
    inputSchema: {
      type: 'object',
      properties: { symbols: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20, description: '标的列表' } },
      required: ['symbols'],
    },
  },
  {
    name: 'get_kline',
    description: '获取日线/周线/月线/分钟 K 线，含 OHLCV 与涨跌幅。',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: '标的代码' },
        period: { type: 'number', enum: [1, 5, 15, 30, 60, 101, 102, 103], default: 101, description: '101=日线，102=周线，103=月线' },
        adjust: { type: 'number', enum: [0, 1, 2], default: 1, description: '0=不复权，1=前复权，2=后复权' },
        limit: { type: 'number', default: 120, minimum: 30, maximum: 500 },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'search_securities',
    description: '按名称、代码或拼音搜索证券，返回统一 symbol（A 股 6 位；港股/美股为 market.code）。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'number', default: 10, minimum: 1, maximum: 20 },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_intel',
    description: '检索本地情报库（新闻、快讯、公告、研报），支持中文关键词 BM25、标的、板块、时间与重要度过滤。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '中文关键词，可为空' },
        symbol: { type: 'string', description: '限定标的' },
        sector: { type: 'string', description: '限定板块，如 半导体' },
        days: { type: 'number', default: 30, minimum: 1, maximum: 180 },
        minImportance: { type: 'number', default: 0, minimum: 0, maximum: 1 },
        limit: { type: 'number', default: 20, minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: 'get_evidence_chain',
    description: '获取某个标的的情报证据链：情绪、正负面数量、关键事件、按日时间线与来源引用。',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        days: { type: 'number', default: 30, minimum: 1, maximum: 180 },
        query: { type: 'string', description: '可选，按关键词对证据排序' },
        limit: { type: 'number', default: 20, minimum: 1, maximum: 50 },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'get_filings',
    description: '获取某个标的已解析的公告全文摘要：SEC 财报科目/风险段落/指引，港交所公告分类与报告期；未解析时返回空列表。',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        limit: { type: 'number', default: 10, minimum: 1, maximum: 50 },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'get_stock_brief',
    description: '获取个股综合研判：行情、技术评分、情报摘要、证据链、持仓与参考动作、风险、止损参考。',
    inputSchema: {
      type: 'object',
      properties: { symbol: { type: 'string' } },
      required: ['symbol'],
    },
  },
  {
    name: 'get_market_overview',
    description: '获取 A 股市场概览：指数、涨跌家数、涨跌停、板块资金/行业涨跌、风向评分与重要情报。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_portfolio',
    description: '获取本地持仓账本：市值、现金、浮动/已实现盈亏、权重、行业集中度与风险提示；非人民币按当前汇率折算。',
    inputSchema: { type: 'object', properties: { portfolioId: { type: 'number', default: 1, minimum: 1 } } },
  },
  {
    name: 'get_portfolio_risk',
    description: '获取组合级风险：年化波动、最大回撤、夏普、合成基准 Beta、相关性矩阵、分散度与再平衡提示。',
    inputSchema: { type: 'object', properties: { portfolioId: { type: 'number', default: 1, minimum: 1 } } },
  },
  {
    name: 'get_watchlist',
    description: '获取自选列表，可附带技术评分与近 7 日情报摘要。',
    inputSchema: {
      type: 'object',
      properties: { withSignals: { type: 'boolean', default: true } },
    },
  },
  {
    name: 'get_daily_brief',
    description: '读取已生成的每日简报（不触发生成，只读）。',
    inputSchema: {
      type: 'object',
      properties: { date: { type: 'string', description: 'YYYY-MM-DD，默认今天' } },
    },
  },
  {
    name: 'run_backtest',
    description: '用当前技术评分规则回测标的：次日开盘成交、8% 止损、最长 60 日，对比买入持有。',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        days: { type: 'number', default: 500, minimum: 120, maximum: 800 },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'get_intel_timeline',
    description: '按日查看某个标的的情报时间线。',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        days: { type: 'number', default: 30, minimum: 1, maximum: 180 },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'get_audit_log',
    description: '读取本地写操作审计日志（只读）。记录 MCP 写工具的预览与执行。',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', default: 30, minimum: 1, maximum: 200 } },
    },
  },
];

const WRITE_TOOLS = [
  {
    name: 'record_trade',
    description:
      '记录一笔交易到本地账本。需要两步确认：第一次调用返回 preview 与 confirmToken，核对后带 confirmToken 再次调用才写入。仅在 MCP_WRITE=1 时可用。',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: '标的代码，如 600519 / 00700 / 105.AAPL' },
        side: { type: 'string', enum: ['buy', 'sell'] },
        price: { type: 'number', minimum: 0.0001 },
        qty: { type: 'number', minimum: 0.0001 },
        fee: { type: 'number', default: 0 },
        tradeDate: { type: 'string', description: 'YYYY-MM-DD，默认今天' },
        note: { type: 'string' },
        confirmToken: { type: 'string', description: '预览返回的确认令牌；不填则只预览不写入' },
      },
      required: ['code', 'side', 'price', 'qty'],
    },
  },
  {
    name: 'add_alert',
    description:
      '新增价格/涨跌幅提醒。两步确认：不带 confirmToken 只预览；带 confirmToken 才写入。仅在 MCP_WRITE=1 时可用。',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        type: { type: 'string', enum: ['price_above', 'price_below', 'pct_above', 'pct_below'] },
        threshold: { type: 'number' },
        note: { type: 'string' },
        confirmToken: { type: 'string' },
      },
      required: ['code', 'type', 'threshold'],
    },
  },
  {
    name: 'add_watch',
    description: '加入自选。两步确认：不带 confirmToken 只预览；带 confirmToken 才写入。仅在 MCP_WRITE=1 时可用。',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        name: { type: 'string' },
        note: { type: 'string' },
        confirmToken: { type: 'string' },
      },
      required: ['code'],
    },
  },
];

const TOOLS = [...READ_TOOLS, ...(config.mcp.writeEnabled ? WRITE_TOOLS : [])];
let toolPolicy = buildToolPolicy({
  toolNames: TOOLS.map((t) => t.name),
  allow: config.mcp.allowTools,
  deny: config.mcp.denyTools,
  clientPermissions: config.mcp.clientPermissions,
  clientName,
});

function requireSymbol(value) {
  if (!isSymbolInput(value)) throw new Error('symbol 格式无效（示例：600519 / 00700 / 105.AAPL）');
  return String(value);
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

const pendingWrites = new Map();
const CONFIRM_TTL_MS = 5 * 60 * 1000;

function cleanupPending() {
  const now = Date.now();
  for (const [token, item] of pendingWrites) if (item.expiresAt < now) pendingWrites.delete(token);
}

function stageWrite(action, input, preview) {
  cleanupPending();
  const token = crypto.randomBytes(16).toString('hex');
  const expiresAt = Date.now() + CONFIRM_TTL_MS;
  pendingWrites.set(token, { action, hash: stableStringify(input), expiresAt });
  recordAudit({ actor: `mcp:${clientName}`, action: `${action}.preview`, target: preview.code || '', payload: input, result: preview, ok: true });
  return {
    requiresConfirmation: true,
    token,
    expiresAt: new Date(expiresAt).toISOString(),
    preview,
    warning: '写操作尚未执行。核对 preview 后，带 confirmToken 再次调用同一工具；令牌 5 分钟内有效。',
  };
}

function consumeWrite(action, input, token) {
  cleanupPending();
  const item = pendingWrites.get(String(token || ''));
  if (!item) throw new Error('确认令牌无效或已过期，请重新预览');
  if (item.action !== action) throw new Error('确认令牌与工具不匹配');
  if (item.hash !== stableStringify(input)) throw new Error('确认参数与预览不一致，请重新预览');
  pendingWrites.delete(String(token));
}

async function resolveWriteTarget(input) {
  const raw = requireSymbol(input);
  const info = await resolveSymbol(raw);
  if (!info) throw new Error('未找到该证券');
  const code = info.canonical;
  let name = findSecurityByCode(info.display)?.name || '';
  if (!name) {
    try {
      const map = await getQuotes([code]);
      name = map.get(code)?.name || '';
    } catch {
      name = '';
    }
  }
  return { code, displayCode: info.display, name: name || code, currency: currencyOfSymbol(code) };
}

async function validateTradeInput(input) {
  const target = await resolveWriteTarget(input.code);
  const side = String(input.side || '');
  if (!['buy', 'sell'].includes(side)) throw new Error('side 必须是 buy 或 sell');
  const price = Number(input.price);
  const qty = Number(input.qty);
  const fee = Number(input.fee) || 0;
  if (!(price > 0) || !(qty > 0)) throw new Error('price 和 qty 必须为正数');
  if (fee < 0) throw new Error('fee 不能为负');
  const tradeDate = String(input.tradeDate || bjDate()).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) throw new Error('tradeDate 必须是 YYYY-MM-DD');
  if (side === 'sell') {
    const held = computePositions(listTrades(1000)).find((p) => p.code === target.code);
    if (!held || qty > held.qty + 1e-9) throw new Error(`卖出数量超过持仓（当前 ${held?.qty || 0} 股）`);
  }
  return {
    ...target,
    name: input.name ? String(input.name) : target.name,
    side,
    price,
    qty,
    fee,
    tradeDate,
    note: String(input.note || 'MCP 写入'),
  };
}

async function tradeWrite(args) {
  const { confirmToken, ...input } = args;
  if (!confirmToken) {
    const v = await validateTradeInput(input);
    return stageWrite('record_trade', input, {
      code: v.code,
      displayCode: v.displayCode,
      name: v.name,
      side: v.side,
      price: v.price,
      qty: v.qty,
      fee: v.fee,
      tradeDate: v.tradeDate,
      currency: v.currency,
      estimatedAmount: Math.round((v.price * v.qty + v.fee) * 100) / 100,
    });
  }
  try {
    const v = await validateTradeInput(input);
    consumeWrite('record_trade', input, confirmToken);
    const id = addTrade({ code: v.code, name: v.name, side: v.side, price: v.price, qty: v.qty, fee: v.fee, tradeDate: v.tradeDate, note: v.note });
    const result = { tradeId: id, code: v.code, name: v.name, side: v.side, price: v.price, qty: v.qty, fee: v.fee, tradeDate: v.tradeDate };
    recordAudit({ actor: `mcp:${clientName}`, action: 'trade.record', target: v.code, payload: input, result, ok: true });
    return { ok: true, ...result, auditLogged: true };
  } catch (err) {
    recordAudit({ actor: `mcp:${clientName}`, action: 'trade.record', target: String(input.code || ''), payload: input, result: { error: err.message }, ok: false });
    throw err;
  }
}

const ALERT_LABEL = { price_above: '价格突破', price_below: '价格跌破', pct_above: '涨幅超过', pct_below: '跌幅超过' };

async function validateAlertInput(input) {
  const target = await resolveWriteTarget(input.code);
  const types = Object.keys(ALERT_LABEL);
  if (!types.includes(input.type)) throw new Error(`type 必须是 ${types.join(' / ')}`);
  const threshold = Number(input.threshold);
  if (!Number.isFinite(threshold)) throw new Error('threshold 必须是数字');
  const unit = target.currency === 'HKD' ? '港元' : target.currency === 'USD' ? '美元' : '元';
  const description = String(input.type).startsWith('pct')
    ? `${ALERT_LABEL[input.type]} ${threshold}%`
    : `${ALERT_LABEL[input.type]} ${threshold} ${unit}`;
  return { ...target, type: input.type, threshold, note: String(input.note || 'MCP 写入'), description };
}

async function alertWrite(args) {
  const { confirmToken, ...input } = args;
  if (!confirmToken) {
    const v = await validateAlertInput(input);
    return stageWrite('add_alert', input, {
      code: v.code,
      displayCode: v.displayCode,
      name: v.name,
      type: v.type,
      threshold: v.threshold,
      description: v.description,
      currency: v.currency,
    });
  }
  try {
    const v = await validateAlertInput(input);
    consumeWrite('add_alert', input, confirmToken);
    const alert = addAlert({ code: v.code, name: v.name, type: v.type, threshold: v.threshold, note: v.note });
    recordAudit({ actor: `mcp:${clientName}`, action: 'alert.add', target: v.code, payload: input, result: { alertId: alert.id }, ok: true });
    return { ok: true, alert, auditLogged: true };
  } catch (err) {
    recordAudit({ actor: `mcp:${clientName}`, action: 'alert.add', target: String(input.code || ''), payload: input, result: { error: err.message }, ok: false });
    throw err;
  }
}

async function validateWatchInput(input) {
  const target = await resolveWriteTarget(input.code);
  return { ...target, name: input.name ? String(input.name) : target.name, note: String(input.note || 'MCP 写入') };
}

async function watchWrite(args) {
  const { confirmToken, ...input } = args;
  if (!confirmToken) {
    const v = await validateWatchInput(input);
    return stageWrite('add_watch', input, { code: v.code, displayCode: v.displayCode, name: v.name, note: v.note });
  }
  try {
    const v = await validateWatchInput(input);
    consumeWrite('add_watch', input, confirmToken);
    const row = addWatch(v.code, v.name, v.note);
    recordAudit({ actor: `mcp:${clientName}`, action: 'watch.add', target: v.code, payload: input, result: { code: row.code, name: row.name }, ok: true });
    return { ok: true, watch: row, auditLogged: true };
  } catch (err) {
    recordAudit({ actor: `mcp:${clientName}`, action: 'watch.add', target: String(input.code || ''), payload: input, result: { error: err.message }, ok: false });
    throw err;
  }
}

async function callTool(name, args = {}) {
  if (!config.mcp.writeEnabled && WRITE_TOOLS.some((t) => t.name === name)) {
    throw new Error('写工具未启用（设置 MCP_WRITE=1 后重启 MCP Server）');
  }
  if (!isToolAllowed(toolPolicy, name)) {
    throw new Error(`工具 ${name} 未被该客户端允许（MCP_TOOLS_ALLOW / MCP_TOOLS_DENY / MCP_CLIENT_PERMISSIONS）`);
  }
  switch (name) {
    case 'record_trade':
      return tradeWrite(args);
    case 'add_alert':
      return alertWrite(args);
    case 'add_watch':
      return watchWrite(args);
    case 'get_audit_log':
      return { writeEnabled: config.mcp.writeEnabled, items: listAudit(Number(args.limit) || 30) };
    case 'get_quote': {
      const symbols = Array.isArray(args.symbols) ? args.symbols.slice(0, 20).map(requireSymbol) : [];
      if (!symbols.length) throw new Error('symbols 不能为空');
      const map = await getQuotes(symbols);
      return { quotes: symbols.map((s) => map.get(s)).filter(Boolean) };
    }
    case 'get_kline': {
      const symbol = requireSymbol(args.symbol);
      const period = [1, 5, 15, 30, 60, 101, 102, 103].includes(Number(args.period)) ? Number(args.period) : 101;
      const adjust = [0, 1, 2].includes(Number(args.adjust)) ? Number(args.adjust) : 1;
      const limit = Math.min(500, Math.max(30, Number(args.limit) || 120));
      const k = await getKlineCached(symbol, { period, adjust, limit });
      return { symbol, period, adjust, ...k };
    }
    case 'search_securities': {
      const query = String(args.query || '').trim();
      if (!query) throw new Error('query 不能为空');
      const local = searchSecuritiesLocal(query, 10).map((s) => ({ ...s, symbol: s.code, marketLabel: 'A股', source: 'local' }));
      let remote = [];
      try {
        remote = (await searchRemote(query, 10)).map((s) => ({
          ...s,
          symbol: canonicalizeSearchHit(s),
          displayCode: s.code,
          source: 'remote',
        }));
      } catch {
        remote = [];
      }
      const seen = new Set();
      const rows = [...local, ...remote].filter((s) => (seen.has(s.symbol) ? false : (seen.add(s.symbol), true)));
      return { query, items: rows.slice(0, Math.min(20, Number(args.limit) || 10)) };
    }
    case 'search_intel': {
      if (args.symbol && isSymbolInput(args.symbol)) {
        return evidenceChain(args.symbol, Number(args.days) || 30, { query: args.query || null, limit: Number(args.limit) || 20 });
      }
      return searchEvidence({
        query: String(args.query || ''),
        sector: args.sector || null,
        days: Number(args.days) || 30,
        minImportance: Number(args.minImportance) || 0,
        limit: Number(args.limit) || 20,
      });
    }
    case 'get_evidence_chain': {
      const symbol = requireSymbol(args.symbol);
      return evidenceChain(symbol, Number(args.days) || 30, { query: args.query || null, limit: Number(args.limit) || 20 });
    }
    case 'get_filings': {
      const symbol = requireSymbol(args.symbol);
      return { symbol, items: listParsedFilings(symbol, Number(args.limit) || 10) };
    }
    case 'get_stock_brief': {
      const symbol = requireSymbol(args.symbol);
      const bundle = await stockBundle(symbol, { includeKline: false, includeEvidence: true });
      if (!bundle) throw new Error('未找到该证券');
      return bundle;
    }
    case 'get_market_overview':
      return getMarketState();
    case 'get_portfolio':
      return portfolioSummary({ portfolioId: Math.max(1, Number(args.portfolioId) || 1) });
    case 'get_portfolio_risk': {
      const summary = await portfolioSummary({ portfolioId: Math.max(1, Number(args.portfolioId) || 1) });
      return portfolioRisk(summary);
    }
    case 'get_watchlist':
      return args.withSignals === false
        ? db.prepare('SELECT * FROM watchlist ORDER BY added_at ASC').all()
        : watchlistWithSignals({ concurrency: 3 });
    case 'get_daily_brief': {
      const date = args.date || bjDate();
      const row = db.prepare('SELECT * FROM briefs WHERE date = ?').get(date);
      return row ? { available: true, ...JSON.parse(row.json) } : { available: false, date };
    }
    case 'run_backtest': {
      const symbol = requireSymbol(args.symbol);
      const days = Math.min(800, Math.max(120, Number(args.days) || 500));
      const k = await getKlineCached(symbol, { limit: days });
      return backtestSignal(k.data);
    }
    case 'get_intel_timeline': {
      const symbol = requireSymbol(args.symbol);
      return intelTimeline(symbol, Number(args.days) || 30);
    }
    default:
      throw new Error(`未知工具 ${name}`);
  }
}

function send(msg) {
  if (msg) process.stdout.write(`${JSON.stringify(msg)}\n`);
}
function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}
function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handle(msg) {
  const { id, method, params } = msg;
  if (method === 'initialize') {
    clientName = params?.clientInfo?.name || 'unknown';
    toolPolicy = buildToolPolicy({
      toolNames: TOOLS.map((t) => t.name),
      allow: config.mcp.allowTools,
      deny: config.mcp.denyTools,
      clientPermissions: config.mcp.clientPermissions,
      clientName,
    });
    if (toolPolicy.unknownToolNames.length) {
      console.error(`[mcp] 权限配置中有未知工具名：${toolPolicy.unknownToolNames.join(',')}`);
    }
    const restrictedNote = toolPolicy.restricted ? ` 当前客户端可用 ${toolPolicy.allowed.size}/${TOOLS.length} 个工具。` : '';
    return reply(id, {
      protocolVersion: params?.protocolVersion || '2024-11-05',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVER_NAME, version: VERSION },
      instructions:
        (config.mcp.writeEnabled
          ? 'A 股/港股/美股情报与研究工具。当前已通过 MCP_WRITE=1 启用写工具，所有写入需两步确认并记录审计。结论为研究参考，不构成投资建议。'
          : '只读的 A 股/港股/美股情报与研究工具。写工具默认关闭；如需记录交易/提醒/自选，请显式设置 MCP_WRITE=1。结论为研究参考，不构成投资建议。') + restrictedNote,
    });
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;
  if (method === 'ping') return reply(id, {});
  if (method === 'tools/list') return reply(id, { tools: TOOLS.filter((t) => isToolAllowed(toolPolicy, t.name)) });
  if (method === 'tools/call') {
    const name = params?.name;
    try {
      const data = await callTool(name, params?.arguments || {});
      const structured = typeof data === 'object' && data !== null && !Array.isArray(data) ? data : { items: data };
      return reply(id, {
        content: [{ type: 'text', text: JSON.stringify(structured, null, 2) }],
        structuredContent: structured,
      });
    } catch (err) {
      return reply(id, {
        content: [{ type: 'text', text: `工具执行失败：${err.message}` }],
        isError: true,
      });
    }
  }
  if (id !== undefined) replyError(id, -32601, `Method not found: ${method}`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    replyError(null, -32700, 'Parse error');
    return;
  }
  handle(msg).catch((err) => {
    if (msg.id !== undefined) replyError(msg.id, -32603, err.message);
    else console.error('[mcp]', err.message);
  });
});
rl.on('close', () => process.exit(0));

console.error(`[mcp] ${SERVER_NAME} v${VERSION} ready (stdio, ${config.mcp.writeEnabled ? 'read+write' : 'read-only'})`);
