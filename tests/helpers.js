export function makeKlines(n = 160, { start = 100, driftPct = 0.35, wavePct = 0, waveLen = 12, volume = 10000, startDay = '2025-01-01' } = {}) {
  const out = [];
  let close = start;
  let day = new Date(startDay + 'T00:00:00Z');
  for (let i = 0; i < n; i++) {
    const open = close;
    const wave = wavePct ? 1 + (wavePct / 100) * Math.sin((i / waveLen) * Math.PI * 2) : 1;
    close = Math.max(1, close * (1 + driftPct / 100) * wave);
    const high = Math.max(open, close) * 1.012;
    const low = Math.min(open, close) * 0.988;
    out.push({
      date: day.toISOString().slice(0, 10),
      open: +open.toFixed(2),
      close: +close.toFixed(2),
      high: +high.toFixed(2),
      low: +low.toFixed(2),
      volume: Math.round(volume * (0.8 + (i % 7) * 0.07)),
      amount: Math.round(volume * close),
      pct: +(((close / open) - 1) * 100).toFixed(2),
      turnover: 1,
    });
    day = new Date(day.getTime() + 86400000);
  }
  return out;
}
