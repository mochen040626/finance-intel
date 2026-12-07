import { db } from '../db.js';
import { getQuote, getKlineCached } from '../services.js';
import { isAShareSymbol } from '../symbols.js';
import { technicalSignal } from './signal.js';
import { intelForSymbol, intelSummary } from '../intel/store.js';
import { evidenceChain } from '../intel/evidence.js';
import { listParsedFilings } from '../intel/filings-store.js';
import { getMarketState } from './market.js';
import { portfolioSummary } from './portfolio.js';
import { buildAdvice } from './advisor.js';

export async function stockBundle(symbol, { includeKline = true, includeEvidence = true, includePortfolio = true } = {}) {
  const quote = await getQuote(symbol);
  if (!quote) return null;
  const code = quote.symbol || String(symbol);
  const kRes = await getKlineCached(code, { limit: 260 });
  const kline = kRes.data;
  const [market, portfolio] = await Promise.all([
    getMarketState(),
    includePortfolio ? portfolioSummary() : Promise.resolve(null),
  ]);
  const summary = intelSummary(code, 7);
  const rows = intelForSymbol(code, 30, 40);
  const evidence = includeEvidence ? evidenceChain(code, 30) : null;
  const sig = technicalSignal(kline, quote);
  const marketForAdvice = isAShareSymbol(code)
    ? market
    : { regime: { label: '海外', score: 50, reasons: ['未接入海外大盘风向，市场因子按中性处理'] } };
  const position = portfolio?.positions.find((p) => p.code === code) || null;
  const advice = kline.length
    ? buildAdvice({ code, name: quote.name, quote, kline, summary, market: marketForAdvice, position, portfolioWarnings: portfolio?.warnings || [], currency: quote.currency || 'CNY' })
    : null;
  const watch = Boolean(
    db.prepare('SELECT 1 FROM watchlist WHERE code = ?').get(code) ||
    db.prepare('SELECT 1 FROM watchlist WHERE code = ?').get(String(symbol)),
  );
  return {
    symbol: code,
    quote,
    kline: includeKline ? kline.slice(-160) : undefined,
    technical: {
      available: sig.available,
      score: sig.score,
      label: sig.label,
      parts: sig.parts,
      signals: sig.signals,
      negativeSignals: sig.negativeSignals || [],
      risk: sig.risk,
      levels: sig.levels,
      latest: sig.latest,
    },
    intel: { summary, rows },
    evidence,
    filings: listParsedFilings(code, 8),
    advice,
    position,
    market: marketForAdvice.regime,
    watch,
    klineUpdatedAt: kRes.updatedAt,
  };
}
