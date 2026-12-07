import { maxDrawdown } from './indicators.js';
import { technicalSignal } from './signal.js';

/**
 * 用历史日线滚动计算技术评分，验证「强信号买入、弱信号卖出」是否有统计优势。
 * 信号基于当日收盘计算，次日开盘成交，避免未来函数。
 */
export function backtestSignal(klines, { buyScore = 62, sellScore = 42, stopPct = 8, maxHoldDays = 60 } = {}) {
  if (!klines || klines.length < 90) {
    return { available: false, message: '历史数据不足 90 个交易日，无法回测' };
  }
  const start = 60;
  const INITIAL = 1000000;
  let cash = INITIAL;
  let shares = 0;
  let entry = null;
  let entryStop = null;
  let holdDays = 0;
  const trades = [];
  const equity = [];
  const benchmark = [];
  const basePrice = klines[start].close;
  let pending = null;

  for (let i = start; i < klines.length; i++) {
    const bar = klines[i];
    // 执行前一日信号
    if (pending?.type === 'buy' && shares === 0) {
      const price = bar.open || bar.close;
      shares = Math.floor(cash / price / 100) * 100;
      if (shares > 0) {
        cash -= shares * price;
        entry = { date: bar.date, price, score: pending.score };
        entryStop = price * (1 - stopPct / 100);
        holdDays = 0;
      }
      pending = null;
    } else if (pending?.type === 'sell' && shares > 0) {
      const price = bar.open || bar.close;
      const pnlPct = ((price - entry.price) / entry.price) * 100;
      cash += shares * price;
      trades.push({ entryDate: entry.date, entryPrice: entry.price, exitDate: bar.date, exitPrice: price, pnlPct, holdDays, reason: pending.reason });
      shares = 0;
      entry = null;
      pending = null;
    }

    if (shares > 0) {
      holdDays++;
      if (bar.close < entryStop) {
        const price = bar.close;
        const pnlPct = ((price - entry.price) / entry.price) * 100;
        cash += shares * price;
        trades.push({ entryDate: entry.date, entryPrice: entry.price, exitDate: bar.date, exitPrice: price, pnlPct, holdDays, reason: '止损' });
        shares = 0;
        entry = null;
      } else if (holdDays >= maxHoldDays) {
        const price = bar.close;
        const pnlPct = ((price - entry.price) / entry.price) * 100;
        cash += shares * price;
        trades.push({ entryDate: entry.date, entryPrice: entry.price, exitDate: bar.date, exitPrice: price, pnlPct, holdDays, reason: '最长持有期' });
        shares = 0;
        entry = null;
      }
    }

    const markToMarket = cash + shares * bar.close;
    equity.push({ date: bar.date, value: markToMarket });
    benchmark.push({ date: bar.date, value: (INITIAL / basePrice) * bar.close });

    if (i < klines.length - 1) {
      const sig = technicalSignal(klines.slice(0, i + 1), { price: bar.close, changePct: bar.pct });
      if (!sig.available) continue;
      if (shares === 0 && sig.score >= buyScore) pending = { type: 'buy', score: sig.score };
      else if (shares > 0 && (sig.score <= sellScore || (sig.latest?.ma20 && bar.close < sig.latest.ma20 && sig.score < 50))) {
        pending = { type: 'sell', reason: sig.score <= sellScore ? `评分降至 ${sig.score}` : '跌破20日线' };
      }
    }
  }

  if (shares > 0) {
    const bar = klines[klines.length - 1];
    cash += shares * bar.close;
  }
  const final = equity[equity.length - 1].value;
  const benchmarkFinal = benchmark[benchmark.length - 1].value;
  const years = equity.length / 244;
  const totalReturn = (final / INITIAL - 1) * 100;
  const benchReturn = (benchmarkFinal / INITIAL - 1) * 100;
  const wins = trades.filter((t) => t.pnlPct > 0).length;
  return {
    available: true,
    params: { buyScore, sellScore, stopPct, maxHoldDays },
    period: { from: klines[start].date, to: klines[klines.length - 1].date, days: equity.length },
    totalReturn: Math.round(totalReturn * 100) / 100,
    benchmarkReturn: Math.round(benchReturn * 100) / 100,
    excessReturn: Math.round((totalReturn - benchReturn) * 100) / 100,
    annualized: years > 0 ? Math.round((((final / INITIAL) ** (1 / years) - 1) * 100) * 100) / 100 : null,
    maxDrawdown: Math.round(maxDrawdown(equity.map((e) => e.value)) * 100) / 100,
    benchmarkMaxDrawdown: Math.round(maxDrawdown(benchmark.map((e) => e.value)) * 100) / 100,
    trades: trades.length,
    winRate: trades.length ? Math.round((wins / trades.length) * 1000) / 10 : null,
    avgTrade: trades.length ? Math.round((trades.reduce((a, t) => a + t.pnlPct, 0) / trades.length) * 100) / 100 : null,
    tradeList: trades.slice(-20),
    equity: equity.filter((_, i) => i % Math.max(1, Math.floor(equity.length / 120)) === 0),
    benchmark: benchmark.filter((_, i) => i % Math.max(1, Math.floor(benchmark.length / 120)) === 0),
    note: '回测使用次日开盘成交、包含止损，不含交易成本与滑点；历史表现不代表未来。',
  };
}
