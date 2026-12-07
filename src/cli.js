import { ask, HELP } from './query/ask.js';
import { getQuote, getKlineCached } from './services.js';
import { canonicalizeSearchHit, isSymbolInput } from './symbols.js';
import { searchRemote } from './sources/eastmoney.js';
import { technicalSignal } from './analysis/signal.js';
import { intelForSymbol, intelSummary, marketDigest, queryIntel, sentimentLabel } from './intel/store.js';
import { portfolioSummary, listTrades } from './analysis/portfolio.js';
import { watchlistWithSignals } from './analysis/watch.js';
import { generateBrief } from './analysis/brief.js';
import { getMarketState } from './analysis/market.js';
import { collectIntel, collectMarket } from './ingest/collector.js';
import { resolveSymbol } from './intel/tagger.js';
import { retagIntel } from './intel/retag.js';

const argv = process.argv.slice(2);
const json = argv.includes('--json');
const args = argv.filter((a) => a !== '--json');
const cmd = (args.shift() || 'help').toLowerCase();

function out(v) {
  if (json) return console.log(JSON.stringify(v, null, 2));
  if (typeof v === 'string') return console.log(v);
  console.log(JSON.stringify(v, null, 2));
}

async function main() {
  if (cmd === 'help' || cmd === '-h' || cmd === '--help') return out(HELP);

  if (cmd === 'ask') {
    const q = args.join(' ').trim();
    if (!q) return out(HELP);
    const r = await ask(q, { useLLM: true });
    if (json) return out(r);
    console.log(`\n[${r.intentLabel}] ${r.answer}`);
    if (r.commentary) console.log(`\n模型解读：${r.commentary}`);
    if (r.cards?.length) {
      console.log('\n相关情报：');
      for (const c of r.cards.slice(0, 5)) console.log(`- ${c.title}（${c.source} ${c.publishedAt}）${c.url || ''}`);
    }
    if (r.suggestions?.length) console.log(`\n可以继续问：${r.suggestions.join(' / ')}`);
    return;
  }

  if (cmd === 'quote') {
    let code = args.find((a) => isSymbolInput(a));
    if (!code && args.length) {
      const local = resolveSymbol(args.join(' '));
      code = local[0]?.code || null;
      if (!code) {
        try {
          const rows = await searchRemote(args.join(' '), 5);
          const hit = rows.find((r) => /AStock|Index|Fund|UsStock|HK/i.test(r.classify || ''));
          code = hit ? canonicalizeSearchHit(hit) : null;
        } catch {
          code = null;
        }
      }
    }
    if (!code) return out('用法：npm run cli -- quote 600519 / 00700 / 105.AAPL');
    const q = await getQuote(code);
    if (!q) return out(`未取到 ${code} 行情`);
    const { data: k } = await getKlineCached(q.symbol || code, { limit: 160 });
    const sig = technicalSignal(k, q);
    if (json) return out({ quote: q, technical: sig });
    console.log(`${q.name} ${q.displayCode || q.code}  ${q.price} ${q.currency || 'CNY'}  ${q.changePct >= 0 ? '+' : ''}${q.changePct}%  成交 ${(q.amount / 1e8).toFixed(2)} 亿`);
    console.log(`技术评分 ${sig.score}（${sig.label}）：${sig.signals.join('；') || '—'}`);
    console.log(`支撑 ${sig.levels.support ?? '—'} / 压力 ${sig.levels.resistance ?? '—'} / 止损参考 ${sig.levels.stopRef ?? '—'}`);
    return;
  }

  if (cmd === 'intel') {
    const sym = args.length ? resolveSymbol(args.join(' '))[0] : null;
    if (sym) {
      const rows = intelForSymbol(sym.code, 14, 20);
      const sum = intelSummary(sym.code, 7);
      if (json) return out({ symbol: sym, summary: sum, rows });
      console.log(`${sym.name}（${sym.code}）近7日 ${sum.count} 条，情绪 ${sentimentLabel(sum.sentiment)}`);
      for (const r of rows) console.log(`[${r.importance.toFixed(2)}] ${r.publishedAt} ${r.title}（${r.source}）`);
    } else {
      const d = marketDigest({ hours: 24, limit: 20 });
      if (json) return out(d);
      console.log(`近24小时 ${d.count} 条，情绪 ${sentimentLabel(d.sentiment)}`);
      for (const r of d.top) console.log(`[${r.importance.toFixed(2)}] ${r.publishedAt} ${r.title}（${r.source}）`);
    }
    return;
  }

  if (cmd === 'search') {
    const rows = queryIntel({ q: args.join(' '), limit: 20 });
    if (json) return out(rows);
    for (const r of rows) console.log(`[${r.importance.toFixed(2)}] ${r.publishedAt} ${r.title}（${r.source}）`);
    return;
  }

  if (cmd === 'market') {
    const m = await getMarketState({ refresh: args.includes('--refresh') });
    if (json) return out(m);
    console.log(`市场：${m.regime.label}（${m.regime.score}）  ${m.regime.reasons.join('；')}`);
    for (const i of m.indices) console.log(`${i.name}: ${i.price} ${i.changePct >= 0 ? '+' : ''}${i.changePct}%`);
    console.log(`流入：${m.sectors.inflow.slice(0, 5).map((x) => `${x.name} ${(x.mainNetInflow / 1e8).toFixed(1)}亿`).join('、')}`);
    console.log(`流出：${m.sectors.outflow.slice(0, 5).map((x) => `${x.name} ${(x.mainNetInflow / 1e8).toFixed(1)}亿`).join('、')}`);
    return;
  }

  if (cmd === 'brief') {
    const b = await generateBrief({ force: true });
    if (json) return out(b);
    console.log(b.markdown || b.summary);
    return;
  }

  if (cmd === 'portfolio') {
    const p = await portfolioSummary();
    if (json) return out(p);
    console.log(`市值 ${p.totals.marketValue} 元｜浮动 ${p.totals.unrealized} 元｜已实现 ${p.totals.realized} 元`);
    for (const x of p.positions) console.log(`${x.name}(${x.code}) ${x.qty}股 成本${x.avgCost.toFixed(2)} 现价${x.price} 盈亏${x.pnlPct ?? '—'}%`);
    if (p.warnings.length) console.log(`风险：${p.warnings.join('；')}`);
    return;
  }

  if (cmd === 'watch') {
    const rows = await watchlistWithSignals();
    if (json) return out(rows);
    for (const r of rows) console.log(`${r.name}(${r.code}) ${r.price ?? '—'} ${r.changePct ?? '—'}% 技术${r.signal?.score ?? '—'} 情报${r.intel?.count ?? 0}条`);
    return;
  }

  if (cmd === 'trades') {
    return out(listTrades(100));
  }

  if (cmd === 'collect') {
    const i = await collectIntel({ reason: 'cli' });
    const m = await collectMarket();
    return out({ intel: i, market: { ok: m.ok, error: m.error || null } });
  }

  if (cmd === 'retag') {
    return out(retagIntel({ force: true }));
  }

  return out(`未知命令 ${cmd}\n\n${HELP}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
