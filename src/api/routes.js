import { config } from '../config.js';
import { db, findSecurityByCode, getSetting, searchSecuritiesLocal } from '../db.js';
import { searchRemote } from '../sources/eastmoney.js';
import { getQuote, getQuotes, getKlineCached } from '../services.js';
import { canonicalizeSearchHit, currencyOfMarket, isSymbolInput, marketLabel, resolveSymbol } from '../symbols.js';
import { intelForSymbol, intelSummary, marketDigest, queryIntel, intelTimeline, intelStats } from '../intel/store.js';
import { evidenceChain, searchEvidence } from '../intel/evidence.js';
import { getMarketState } from '../analysis/market.js';
import { stockBundle } from '../analysis/bundle.js';
import { portfolioSummary, listTrades, addTrade, deleteTrade, computePositions } from '../analysis/portfolio.js';
import { portfolioRisk } from '../analysis/risk.js';
import { portfolioPerformance } from '../analysis/performance.js';
import {
  addCashFlow,
  createPortfolio,
  deleteCashFlow,
  deletePortfolio,
  getFxHistory,
  getPortfolio,
  listCashFlows,
  listPortfolios,
  rebalancePlan,
  riskParityTargets,
  sectorNeutralTargets,
} from '../analysis/ledger.js';
import { listWatchlist, addWatch, removeWatch, watchlistWithSignals } from '../analysis/watch.js';
import { listAlerts, addAlert, removeAlert, rearmAlert, checkAlerts } from '../analysis/alerts.js';
import { generateBrief } from '../analysis/brief.js';
import { backtestSignal } from '../analysis/backtest.js';
import { ask } from '../query/ask.js';
import { collectIntel, collectMarket, bootstrap, collectorHealth } from '../ingest/collector.js';
import { schedulerStatus } from '../ingest/scheduler.js';
import { llmStatus } from '../query/llm.js';
import { filingHealth, getFilingDoc, listParsedFilings, parseFilingsForSymbol, parseIntelFiling } from '../intel/filings-store.js';
import { listSubscriptions, pushStatus, removeSubscription, saveSubscription, sendPushToAll } from '../push/webpush.js';
import { exportAudit, listAudit, queryAudit } from '../analysis/audit.js';
import { bjDate, mapLimit, round, toBeijing } from '../utils.js';

const VERSION = '0.7.0';
const startedAt = Date.now();

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

const ok = (res, data) => send(res, 200, { ok: true, data });
const fail = (res, status, message) => send(res, status, { ok: false, error: message });

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error('请求体过大');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function numParam(url, key, def, min, max) {
  const raw = url.searchParams.get(key);
  if (raw === null || raw === '') return def;
  const n = Number(raw);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function portfolioIdParam(url) {
  return Math.max(1, Number(url.searchParams.get('portfolio')) || 1);
}

async function resolveName(symbol) {
  const info = await resolveSymbol(symbol);
  const local = info ? findSecurityByCode(info.display) : findSecurityByCode(symbol);
  if (local?.name) return local.name;
  try {
    const q = await getQuote(symbol);
    return q?.name || '';
  } catch {
    return '';
  }
}

function annualizedVolatility(data = []) {
  const closes = data.map((d) => Number(d.close)).filter((v) => v > 0);
  if (closes.length < 41) return null;
  const rets = [];
  for (let i = 1; i < closes.length; i++) rets.push(closes[i] / closes[i - 1] - 1);
  const n = rets.length;
  const mean = rets.reduce((a, b) => a + b, 0) / n;
  const variance = rets.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1);
  const vol = Math.sqrt(variance) * Math.sqrt(252);
  return Number.isFinite(vol) && vol > 0 ? vol : null;
}

function pctValue(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : def;
}

export async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method;

  try {
    if (method === 'GET' && p === '/api/health') {
      return ok(res, {
        version: VERSION,
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        time: toBeijing(),
        node: process.version,
        features: ['a-share', 'hk', 'us', 'etf', 'global-entities', 'cls-telegraph', 'us-filings', 'hk-filings', 'filing-parse', 'pdf-ocr', 'sec-sections', 'evidence', 'evidence-graph', 'portfolio-risk', 'rebalance-fees', 'sector-neutral', 'risk-parity', 'web-push', 'pwa', 'mcp', 'mcp-policy', 'audit-export', 'offline-snapshot'],
        llm: llmStatus(),
        scheduler: schedulerStatus(),
        collector: collectorHealth(),
        filings: filingHealth(),
        push: pushStatus(),
        mcp: { writeEnabled: config.mcp.writeEnabled },
        alertTick: getSetting('alertsTick', null),
        intelStats: intelStats(),
      });
    }

    if (method === 'GET' && p === '/api/config') {
      return ok(res, {
        version: VERSION,
        intervals: config.intervals,
        briefTime: config.briefTime,
        llm: llmStatus(),
        dataDir: config.dataDir,
        disclaimer: '本工具仅用于公开信息整理与研究参考，不构成投资建议。',
      });
    }

    if (method === 'GET' && p === '/api/market/overview') {
      const state = await getMarketState({ refresh: url.searchParams.get('refresh') === '1' });
      return ok(res, state);
    }

    if (method === 'GET' && p === '/api/quote') {
      const codes = String(url.searchParams.get('codes') || '').split(',').map((s) => s.trim()).filter(isSymbolInput).slice(0, 50);
      if (!codes.length) return fail(res, 400, '缺少 codes 参数（支持 600519 / 00700 / 105.AAPL）');
      const map = await getQuotes(codes);
      return ok(res, codes.map((c) => map.get(c)).filter(Boolean));
    }

    if (method === 'GET' && p === '/api/kline') {
      const code = url.searchParams.get('code');
      if (!isSymbolInput(code)) return fail(res, 400, 'code 格式无效（支持 600519 / 00700 / 105.AAPL）');
      const period = numParam(url, 'period', 101, 1, 103);
      const limit = numParam(url, 'limit', 250, 30, 800);
      const adjust = numParam(url, 'adjust', 1, 0, 2);
      const k = await getKlineCached(code, { period, limit, adjust });
      return ok(res, k);
    }

    if (method === 'GET' && p === '/api/search') {
      const q = String(url.searchParams.get('q') || '').trim();
      if (!q) return ok(res, []);
      const local = searchSecuritiesLocal(q, 10).map((s) => ({
        ...s,
        symbol: s.code,
        displayCode: s.code,
        marketLabel: 'A股',
        currency: 'CNY',
        source: 'local',
      }));
      let remote = [];
      try {
        remote = (await searchRemote(q, 10)).map((s) => ({
          ...s,
          symbol: canonicalizeSearchHit(s),
          displayCode: s.code,
          marketLabel: marketLabel(s.market),
          currency: currencyOfMarket(s.market),
          source: 'remote',
        }));
      } catch {
        remote = [];
      }
      const seen = new Set();
      const merged = [...local, ...remote].filter((s) => {
        if (seen.has(s.symbol)) return false;
        seen.add(s.symbol);
        return true;
      });
      return ok(res, merged.slice(0, 15));
    }

    if (method === 'GET' && p === '/api/intel') {
      const rows = queryIntel({
        limit: numParam(url, 'limit', 50, 1, 200),
        kind: url.searchParams.get('kind') || null,
        symbol: url.searchParams.get('symbol') || null,
        q: url.searchParams.get('q') || null,
        sector: url.searchParams.get('sector') || null,
        minImportance: numParam(url, 'minImportance', 0, 0, 1),
        sinceDays: numParam(url, 'days', 7, 1, 180),
      });
      return ok(res, { rows, stats: intelStats() });
    }

    if (method === 'GET' && p === '/api/intel/stats') {
      return ok(res, intelStats());
    }

    if (method === 'GET' && p === '/api/intel/timeline') {
      const code = url.searchParams.get('code');
      if (!isSymbolInput(code)) return fail(res, 400, 'code 格式无效');
      return ok(res, intelTimeline(code, numParam(url, 'days', 30, 1, 180)));
    }

    if (method === 'GET' && p === '/api/evidence') {
      const symbol = url.searchParams.get('symbol');
      const query = url.searchParams.get('q') || '';
      const days = numParam(url, 'days', 30, 1, 180);
      if (symbol && isSymbolInput(symbol)) {
        return ok(res, evidenceChain(symbol, days, { query: query || null, limit: numParam(url, 'limit', 20, 1, 100) }));
      }
      return ok(
        res,
        searchEvidence({
          query,
          sector: url.searchParams.get('sector') || null,
          days,
          minImportance: numParam(url, 'minImportance', 0, 0, 1),
          limit: numParam(url, 'limit', 20, 1, 100),
        }),
      );
    }

    if (method === 'GET' && p === '/api/filings') {
      const symbol = url.searchParams.get('symbol');
      if (!symbol || !isSymbolInput(symbol)) return fail(res, 400, '缺少 symbol 或格式无效');
      return ok(res, { symbol, items: listParsedFilings(symbol, numParam(url, 'limit', 20, 1, 100)), health: filingHealth() });
    }

    const filingMatch = p.match(/^\/api\/filing\/(.+)$/);
    if (method === 'GET' && filingMatch) {
      const id = decodeURIComponent(filingMatch[1]);
      const row = db.prepare('SELECT id, source, title, url, published_at, symbols, extra FROM intel WHERE id = ?').get(id);
      if (!row) return fail(res, 404, '未找到该公告');
      const doc = getFilingDoc(id);
      return ok(res, {
        id,
        source: row.source,
        title: row.title,
        url: row.url,
        publishedAt: row.published_at,
        symbols: JSON.parse(row.symbols || '[]'),
        doc,
      });
    }

    if (method === 'POST' && p === '/api/filings/parse') {
      const body = await readJson(req);
      if (body.id) {
        const row = db.prepare('SELECT id, source, url, title, published_at, extra FROM intel WHERE id = ?').get(String(body.id));
        if (!row) return fail(res, 404, '未找到该公告');
        return ok(res, await parseIntelFiling(row, { force: body.force !== false }));
      }
      if (!isSymbolInput(body.symbol)) return fail(res, 400, '缺少 symbol 或格式无效');
      const limit = Math.min(50, Math.max(1, Number(body.limit) || 10));
      return ok(res, await parseFilingsForSymbol(body.symbol, { limit, force: body.force !== false }));
    }

    const stockMatch = p.match(/^\/api\/stock\/([^/]+)$/);    if (method === 'GET' && stockMatch) {
      const code = decodeURIComponent(stockMatch[1]);
      if (!isSymbolInput(code)) return fail(res, 400, 'code 格式无效（支持 600519 / 00700 / 105.AAPL）');
      const bundle = await stockBundle(code);
      if (!bundle) return fail(res, 404, '未找到该证券');
      return ok(res, bundle);
    }

    if (method === 'GET' && p === '/api/watchlist') {
      const withSignals = url.searchParams.get('signals') !== '0';
      const rows = withSignals ? await watchlistWithSignals({ concurrency: 3 }) : listWatchlist();
      return ok(res, rows);
    }

    if (method === 'POST' && p === '/api/watchlist') {
      const body = await readJson(req);
      if (!isSymbolInput(body.code)) return fail(res, 400, 'code 格式无效（支持 600519 / 00700 / 105.AAPL）');
      const info = await resolveSymbol(body.code);
      if (!info) return fail(res, 404, '未找到该证券');
      const name = body.name || (await resolveName(info.canonical));
      if (!name) return fail(res, 404, '未找到该证券');
      const row = addWatch(info.canonical, name, body.note || '');
      return ok(res, row);
    }

    const watchDel = p.match(/^\/api\/watchlist\/([^/]+)$/);
    if (method === 'DELETE' && watchDel) {
      const raw = decodeURIComponent(watchDel[1]);
      const info = await resolveSymbol(raw);
      const removed = (info ? removeWatch(info.canonical) : 0) + removeWatch(raw);
      return ok(res, { removed });
    }

    if (method === 'GET' && p === '/api/trades') {
      const pidRaw = url.searchParams.get('portfolio');
      return ok(res, listTrades(numParam(url, 'limit', 200, 1, 1000), pidRaw ? Math.max(1, Number(pidRaw) || 1) : null));
    }

    if (method === 'POST' && p === '/api/trades') {
      const body = await readJson(req);
      if (!isSymbolInput(body.code)) return fail(res, 400, 'code 格式无效（支持 600519 / 00700 / 105.AAPL）');
      const portfolioId = Math.max(1, Number(body.portfolioId) || 1);
      if (!getPortfolio(portfolioId)) return fail(res, 404, '组合不存在');
      const info = await resolveSymbol(body.code);
      if (!info) return fail(res, 404, '未找到该证券');
      if (!['buy', 'sell'].includes(body.side)) return fail(res, 400, 'side 必须是 buy 或 sell');
      const price = Number(body.price);
      const qty = Number(body.qty);
      if (!(price > 0) || !(qty > 0)) return fail(res, 400, 'price 和 qty 必须为正数');
      if (body.side === 'sell') {
        const held = computePositions(listTrades(1000, portfolioId)).find((x) => x.code === info.canonical);
        if (!held || qty > held.qty) return fail(res, 400, `卖出数量超过持仓（当前 ${held?.qty || 0} 股）`);
      }
      const name = body.name || (await resolveName(info.canonical));
      const id = addTrade({
        code: info.canonical,
        name,
        side: body.side,
        price,
        qty,
        fee: Number(body.fee) || 0,
        tradeDate: body.tradeDate || bjDate(),
        note: body.note || '',
        portfolioId,
      });
      return ok(res, { id, trade: listTrades(1000, portfolioId).find((t) => t.id === id) });
    }

    const tradeDel = p.match(/^\/api\/trades\/(\d+)$/);
    if (method === 'DELETE' && tradeDel) {
      return ok(res, { deleted: deleteTrade(tradeDel[1]) });
    }

    if (method === 'GET' && p === '/api/portfolio') {
      const pid = portfolioIdParam(url);
      if (!getPortfolio(pid)) return fail(res, 404, '组合不存在');
      return ok(res, await portfolioSummary({ portfolioId: pid }));
    }

    if (method === 'GET' && p === '/api/portfolio/risk') {
      const pid = portfolioIdParam(url);
      if (!getPortfolio(pid)) return fail(res, 404, '组合不存在');
      const summary = await portfolioSummary({ portfolioId: pid });
      return ok(res, await portfolioRisk(summary));
    }

    if (method === 'GET' && p === '/api/portfolio/performance') {
      const pid = portfolioIdParam(url);
      if (!getPortfolio(pid)) return fail(res, 404, '组合不存在');
      const summary = await portfolioSummary({ portfolioId: pid });
      const benchmarkWeights = url.searchParams.get('benchmark') === 'historical' ? 'historical' : 'current';
      return ok(res, await portfolioPerformance(summary, { days: numParam(url, 'days', 180, 30, 730), benchmarkWeights }));
    }

    if (method === 'POST' && p === '/api/portfolio/rebalance') {
      const body = await readJson(req);
      const pid = Math.max(1, Number(body.portfolioId) || 1);
      if (!getPortfolio(pid)) return fail(res, 404, '组合不存在');
      const summary = await portfolioSummary({ portfolioId: pid });
      const modeRaw = ['equal', 'riskParity', 'sectorNeutral'].includes(body.mode) ? body.mode : 'explicit';
      const rawTargets = Array.isArray(body.targets) ? body.targets.slice(0, 100) : [];
      const targets = [];
      const quotes = new Map();
      const industries = {};
      for (const pos of summary.positions) if (pos.industry) industries[pos.code] = pos.industry;
      for (const item of rawTargets) {
        if (!isSymbolInput(item.code)) return fail(res, 400, `目标代码无效：${item.code}`);
        const info = await resolveSymbol(item.code);
        if (!info) return fail(res, 404, `未找到证券 ${item.code}`);
        const code = info.canonical;
        const pos = summary.positions.find((x) => x.code === code);
        targets.push({ code, weight: Math.max(0, Number(item.weight) || 0), industry: item.industry || pos?.industry || null });
        if (!pos) {
          const q = (await getQuotes([code])).get(code);
          if (q) {
            quotes.set(code, q);
            if (q.industry) industries[code] = q.industry;
          }
        }
      }
      const extraWarnings = [];
      let planTargets = targets;
      let strategy = { mode: modeRaw, label: { explicit: '指定权重', equal: '持仓等权', riskParity: '简易风险平价（逆波动率）', sectorNeutral: '行业中性（行业等权）' }[modeRaw] };
      if (modeRaw === 'riskParity') {
        const allCodes = [...new Set((targets.length ? targets.map((t) => t.code) : summary.positions.map((x) => x.code)))];
        if (!allCodes.length) return fail(res, 400, '暂无持仓或目标，无法计算风险平价');
        const codes = allCodes.slice(0, 20);
        if (allCodes.length > codes.length) extraWarnings.push(`风险平价仅计算前 ${codes.length} 个标的（共 ${allCodes.length} 个）`);
        const klines = await mapLimit(codes, 3, async (code) => {
          try {
            const { data } = await getKlineCached(code, { limit: 160 });
            return { code, data };
          } catch {
            return { code, data: [] };
          }
        });
        const volByCode = {};
        const excluded = [];
        for (const k of klines) {
          if (k.error || !k.data?.length) {
            excluded.push(k.code);
            continue;
          }
          const vol = annualizedVolatility(k.data);
          if (vol) volByCode[k.code] = vol;
          else excluded.push(k.code);
        }
        if (excluded.length) extraWarnings.push(`历史数据不足，未纳入风险平价：${excluded.join('、')}`);
        const rp = riskParityTargets(volByCode);
        if (!rp) return fail(res, 400, '风险平价需要至少 2 个具有 40 个以上交易日历史的标的');
        planTargets = rp;
        strategy = {
          ...strategy,
          excluded,
          weights: rp.map((t) => ({ code: t.code, weight: round(t.weight, 2), annualizedVol: round(volByCode[t.code] * 100, 2) })),
          note: '按年化波动率倒数分配，未考虑相关性；不是完整风险贡献优化',
        };
      } else if (modeRaw === 'sectorNeutral') {
        const codes = [...new Set((targets.length ? targets.map((t) => t.code) : summary.positions.map((x) => x.code)))];
        if (!codes.length) return fail(res, 400, '暂无持仓或目标，无法生成行业中性权重');
        const baseWeights = Object.fromEntries(targets.map((t) => [t.code, t.weight]));
        const sn = sectorNeutralTargets({ codes, industries, baseWeights });
        if (!sn.targets.length) return fail(res, 400, '无法生成行业中性权重');
        planTargets = sn.targets;
        extraWarnings.push(...sn.warnings);
        strategy = { ...strategy, industries: sn.industries, weights: sn.targets.map((t) => ({ code: t.code, industry: t.industry, weight: round(t.weight, 2) })) };
      }
      const constraints = {
        maxWeightPct: pctValue(body.maxWeightPct ?? body.constraints?.maxWeightPct, 0),
        maxIndustryWeightPct: pctValue(body.maxIndustryWeightPct ?? body.constraints?.maxIndustryWeightPct, 0),
      };
      const fees =
        body.fees && typeof body.fees === 'object'
          ? {
              buyBps: Math.max(0, Number(body.fees.buyBps) || 0),
              sellBps: Math.max(0, Number(body.fees.sellBps) || 0),
              sellTaxBps: Math.max(0, Number(body.fees.sellTaxBps) || 0),
              minFeeCny: Math.max(0, Number(body.fees.minFeeCny) || 0),
            }
          : null;
      const fxRates = summary.totals.fx?.rates || { CNY: 1 };
      const plan = rebalancePlan({
        equityCny: summary.totals.equity,
        cashCny: summary.totals.cash,
        positions: summary.positions,
        targets: planTargets,
        cashReservePct: Number(body.cashReservePct) || 0,
        fxRates,
        quotes,
        mode: modeRaw === 'equal' ? 'equal' : 'explicit',
        constraints,
        industries,
        fees,
      });
      return ok(res, { ...plan, strategy, warnings: [...extraWarnings, ...(plan.warnings || [])] });
    }

    if (method === 'GET' && p === '/api/portfolios') {
      return ok(res, listPortfolios());
    }

    if (method === 'POST' && p === '/api/portfolios') {
      const body = await readJson(req);
      return ok(res, createPortfolio(body.name, body.baseCurrency || 'CNY'));
    }

    const portfolioDelete = p.match(/^\/api\/portfolios\/(\d+)$/);
    if (method === 'DELETE' && portfolioDelete) {
      return ok(res, { deleted: deletePortfolio(portfolioDelete[1]) });
    }

    if (method === 'GET' && p === '/api/cashflows') {
      return ok(res, listCashFlows(portfolioIdParam(url), numParam(url, 'limit', 200, 1, 1000)));
    }

    if (method === 'POST' && p === '/api/cashflows') {
      const body = await readJson(req);
      return ok(res, addCashFlow({ ...body, portfolioId: Math.max(1, Number(body.portfolioId) || 1) }));
    }

    const cashflowDelete = p.match(/^\/api\/cashflows\/(\d+)$/);
    if (method === 'DELETE' && cashflowDelete) {
      return ok(res, { deleted: deleteCashFlow(cashflowDelete[1]) });
    }

    if (method === 'GET' && p === '/api/fx/history') {
      const currency = String(url.searchParams.get('currency') || 'USD').toUpperCase();
      return ok(res, await getFxHistory(currency, { days: numParam(url, 'days', 180, 30, 800) }));
    }

    if (method === 'GET' && p === '/api/alerts') {
      return ok(res, listAlerts());
    }

    if (method === 'POST' && p === '/api/alerts') {
      const body = await readJson(req);
      if (!isSymbolInput(body.code)) return fail(res, 400, 'code 格式无效（支持 600519 / 00700 / 105.AAPL）');
      const info = await resolveSymbol(body.code);
      if (!info) return fail(res, 404, '未找到该证券');
      const types = ['price_above', 'price_below', 'pct_above', 'pct_below'];
      if (!types.includes(body.type)) return fail(res, 400, `type 必须是 ${types.join(' / ')}`);
      const threshold = Number(body.threshold);
      if (!Number.isFinite(threshold)) return fail(res, 400, 'threshold 必须是数字');
      const name = body.name || (await resolveName(info.canonical));
      return ok(res, addAlert({ code: info.canonical, name, type: body.type, threshold, note: body.note || '' }));
    }

    const alertDel = p.match(/^\/api\/alerts\/(\d+)$/);
    if (method === 'DELETE' && alertDel) return ok(res, { deleted: removeAlert(alertDel[1]) });

    const alertRearm = p.match(/^\/api\/alerts\/(\d+)\/rearm$/);
    if (method === 'POST' && alertRearm) return ok(res, { rearmed: rearmAlert(alertRearm[1]) });

    if (method === 'POST' && p === '/api/alerts/check') {
      return ok(res, await checkAlerts());
    }

    if (method === 'GET' && p === '/api/alerts/status') {
      const scheduler = schedulerStatus();
      return ok(res, {
        scheduler: { lastAlertAt: scheduler.lastAlertAt, lastAlertTriggers: scheduler.lastAlertTriggers, marketOpen: scheduler.marketOpen },
        tick: getSetting('alertsTick', null),
        note: '页面通知需要页面在后台；Web Push 需 VAPID；服务关闭时可用 npm run alerts:tick 或安装计划任务检查。',
      });
    }

    if (method === 'GET' && p === '/api/push/vapid') {
      return ok(res, pushStatus());
    }

    if (method === 'POST' && p === '/api/push/subscribe') {
      const status = pushStatus();
      if (!status.enabled) return fail(res, 503, status.reason || '后台推送未配置');
      const body = await readJson(req);
      return ok(res, { ...saveSubscription(body.subscription, req.headers['user-agent'] || ''), status: pushStatus() });
    }

    if (method === 'POST' && p === '/api/push/unsubscribe') {
      const body = await readJson(req);
      if (!body.endpoint) return fail(res, 400, '缺少 endpoint');
      return ok(res, { removed: removeSubscription(body.endpoint) });
    }

    if (method === 'GET' && p === '/api/push/subscriptions') {
      return ok(res, { ...pushStatus(), items: listSubscriptions() });
    }

    if (method === 'POST' && p === '/api/push/test') {
      const status = pushStatus();
      if (!status.enabled) return fail(res, 503, status.reason || '后台推送未配置');
      return ok(res, await sendPushToAll({ title: '理财情报助手', body: '这是一条测试推送。', url: '/#watch', tag: 'push-test' }));
    }

    if (method === 'GET' && p === '/api/brief') {
      const date = url.searchParams.get('date') || bjDate();
      const row = db.prepare('SELECT * FROM briefs WHERE date = ?').get(date);
      if (!row) return ok(res, { available: false, date });
      return ok(res, { available: true, ...JSON.parse(row.json) });
    }

    if (method === 'POST' && p === '/api/brief/generate') {
      const body = await readJson(req).catch(() => ({}));
      return ok(res, await generateBrief({ force: body.force !== false }));
    }

    if (method === 'GET' && p === '/api/backtest') {
      const code = url.searchParams.get('code');
      if (!isSymbolInput(code)) return fail(res, 400, 'code 格式无效');
      const k = await getKlineCached(code, { limit: numParam(url, 'days', 500, 120, 800) });
      const result = backtestSignal(k.data);
      return ok(res, result);
    }

    if (method === 'POST' && p === '/api/ask') {
      const body = await readJson(req);
      const q = String(body.q || '').slice(0, 500).trim();
      if (!q) return fail(res, 400, '缺少问题 q');
      const result = await ask(q, { useLLM: body.useLLM !== false });
      db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
        'lastAsk',
        JSON.stringify({ q, at: toBeijing() }),
      );
      return ok(res, result);
    }

    if (method === 'POST' && p === '/api/refresh') {
      const body = await readJson(req).catch(() => ({}));
      const scope = body.scope || 'all';
      if (scope === 'intel') return ok(res, { intel: await collectIntel({ reason: 'api' }) });
      if (scope === 'filings') return ok(res, { filings: await collectIntel({ reason: 'api-filings', forceFilings: true }) });
      if (scope === 'market') return ok(res, { market: await collectMarket() });
      return ok(res, await bootstrap());
    }

    if (method === 'GET' && p === '/api/runs') {
      return ok(res, db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT ?').all(numParam(url, 'limit', 20, 1, 100)));
    }

    if (method === 'GET' && p === '/api/audit') {
      return ok(res, {
        writeEnabled: config.mcp.writeEnabled,
        items: queryAudit({
          limit: numParam(url, 'limit', 30, 1, 5000),
          days: url.searchParams.get('days') ? numParam(url, 'days', 30, 1, 3650) : null,
          action: url.searchParams.get('action') || null,
          actor: url.searchParams.get('actor') || null,
          ok: url.searchParams.get('ok') === null ? null : url.searchParams.get('ok') === '1',
        }),
      });
    }

    if (method === 'GET' && p === '/api/audit/export') {
      const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
      const exported = exportAudit({
        format,
        days: url.searchParams.get('days') ? numParam(url, 'days', 30, 1, 3650) : null,
        limit: numParam(url, 'limit', 5000, 1, 5000),
        action: url.searchParams.get('action') || null,
        actor: url.searchParams.get('actor') || null,
        ok: url.searchParams.get('ok') === null ? null : url.searchParams.get('ok') === '1',
      });
      res.writeHead(200, {
        'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${exported.filename}"`,
        'Cache-Control': 'no-store',
        'X-Audit-Count': String(exported.count),
      });
      res.end(exported.content);
      return;
    }

    if (method === 'GET' && p === '/api/scheduler') {
      return ok(res, schedulerStatus());
    }

    return fail(res, 404, `未知接口 ${method} ${p}`);
  } catch (err) {
    console.error('[api]', p, err);
    return fail(res, 500, err.message || '服务器内部错误');
  }
}
