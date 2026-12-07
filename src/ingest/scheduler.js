import { config } from '../config.js';
import { bjDate, isMainlandMarketOpen, toBeijing } from '../utils.js';
import { collectIntel, collectMarket } from '../ingest/collector.js';
import { checkAlerts } from '../analysis/alerts.js';
import { generateBrief } from '../analysis/brief.js';
import { parsePendingFilings } from '../intel/filings-store.js';
import { db } from '../db.js';

const status = {
  startedAt: null,
  lastIntelAt: null,
  lastMarketAt: null,
  lastAlertAt: null,
  lastBriefAt: null,
  lastBriefDate: null,
  lastBriefCheck: null,
  lastFilingParseAt: null,
  lastFilingParse: null,
  lastAlertTriggers: [],
  lastError: null,
};

let timer = null;
let lastIntel = 0;
let lastMarket = 0;
let lastAlert = 0;
let lastBriefCheck = 0;
let lastFilingParse = 0;
let running = false;

function bjMinutes() {
  const s = toBeijing();
  return Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16));
}

function targetMinutes() {
  const m = String(config.briefTime).match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 8 * 60 + 35;
  return Number(m[1]) * 60 + Number(m[2]);
}

async function maybeBrief() {
  const today = bjDate();
  if (status.lastBriefDate === today) return;
  if (bjMinutes() < targetMinutes()) return;
  try {
    const brief = await generateBrief({ force: false });
    status.lastBriefAt = toBeijing();
    status.lastBriefDate = today;
    return brief;
  } catch (err) {
    status.lastError = `brief: ${err.message}`;
  }
}

async function tick() {
  if (running) return;
  running = true;
  try {
    const now = Date.now();
    const open = isMainlandMarketOpen();
    if (now - lastIntel >= config.intervals.intelMin * 60000) {
      lastIntel = now;
      collectIntel({ reason: 'scheduler' }).catch((err) => (status.lastError = err.message));
      status.lastIntelAt = toBeijing();
    }
    const marketEvery = (open ? config.intervals.marketMin : 30) * 60000;
    if (now - lastMarket >= marketEvery) {
      lastMarket = now;
      collectMarket().catch((err) => (status.lastError = err.message));
      status.lastMarketAt = toBeijing();
    }
    const alertEvery = (open ? 60 : 300) * 1000;
    if (now - lastAlert >= alertEvery) {
      lastAlert = now;
      const res = await checkAlerts();
      status.lastAlertAt = res.at;
      if (res.triggered?.length) status.lastAlertTriggers = [...res.triggered, ...status.lastAlertTriggers].slice(0, 20);
    }
    if (now - lastBriefCheck >= 5 * 60000) {
      lastBriefCheck = now;
      await maybeBrief();
    }
    if (now - lastFilingParse >= 30 * 60000) {
      lastFilingParse = now;
      try {
        const res = await parsePendingFilings({ limit: 3 });
        status.lastFilingParseAt = toBeijing();
        status.lastFilingParse = res;
      } catch (err) {
        status.lastError = `filing-parse: ${err.message}`;
      }
    }
  } catch (err) {
    status.lastError = err.message;
  } finally {
    running = false;
  }
}

export function startScheduler() {
  if (timer) return;
  status.startedAt = toBeijing();
  lastIntel = Date.now();
  lastMarket = Date.now();
  lastAlert = Date.now();
  lastBriefCheck = Date.now();
  lastFilingParse = Date.now();
  timer = setInterval(tick, 30000);
  timer.unref?.();
}

export function stopScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}

export function schedulerStatus() {
  const lastRuns = db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 6').all();
  return {
    ...status,
    running,
    intervals: config.intervals,
    briefTime: config.briefTime,
    marketOpen: isMainlandMarketOpen(),
    lastRuns,
  };
}
