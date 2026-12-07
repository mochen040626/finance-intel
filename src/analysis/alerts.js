import { db } from '../db.js';
import { getQuotes } from '../services.js';
import { currencyOfSymbol, displayCode } from '../symbols.js';
import { notifyAlertTriggers } from '../push/webpush.js';
import { toBeijing } from '../utils.js';

export function listAlerts({ activeOnly = false } = {}) {
  const rows = activeOnly
    ? db.prepare('SELECT * FROM alerts WHERE active = 1 ORDER BY id DESC').all()
    : db.prepare('SELECT * FROM alerts ORDER BY id DESC').all();
  return rows.map(mapAlert);
}

export function mapAlert(r) {
  return {
    id: r.id,
    code: r.code,
    displayCode: displayCode(r.code),
    currency: currencyOfSymbol(r.code),
    name: r.name,
    type: r.type,
    threshold: r.threshold,
    note: r.note,
    active: Boolean(r.active),
    lastValue: r.last_value,
    triggeredAt: r.triggered_at,
    triggeredValue: r.triggered_value,
    createdAt: r.created_at,
  };
}

export function addAlert({ code, name, type, threshold, note = '' }) {
  const r = db
    .prepare('INSERT INTO alerts(code, name, type, threshold, note, active, created_at) VALUES(?, ?, ?, ?, ?, 1, ?)')
    .run(String(code), name || '', type, Number(threshold), note, toBeijing());
  return mapAlert(db.prepare('SELECT * FROM alerts WHERE id = ?').get(Number(r.lastInsertRowid)));
}

export function removeAlert(id) {
  return Number(db.prepare('DELETE FROM alerts WHERE id = ?').run(Number(id)).changes || 0);
}

export function rearmAlert(id) {
  return Number(
    db
      .prepare('UPDATE alerts SET active = 1, triggered_at = NULL, triggered_value = NULL WHERE id = ?')
      .run(Number(id)).changes || 0,
  );
}

const TYPE_LABEL = {
  price_above: '价格突破',
  price_below: '价格跌破',
  pct_above: '涨幅超过',
  pct_below: '跌幅超过',
};

export function alertLabel(a) {
  const unit = a.currency === 'HKD' ? '港元' : a.currency === 'USD' ? '美元' : '元';
  if (a.type === 'pct_above' || a.type === 'pct_below') return `${TYPE_LABEL[a.type]} ${a.threshold}%`;
  return `${TYPE_LABEL[a.type]} ${a.threshold} ${unit}`;
}

export async function checkAlerts() {
  const active = db.prepare('SELECT * FROM alerts WHERE active = 1').all();
  const now = toBeijing();
  if (!active.length) return { checked: 0, triggered: [], at: now };
  const quotes = await getQuotes(active.map((a) => a.code), { maxAgeSec: 30 });
  const triggered = [];
  for (const a of active) {
    const q = quotes.get(a.code);
    if (!q || q.price == null) continue;
    const value = q.price;
    let hit = false;
    if (a.type === 'price_above') hit = value >= a.threshold;
    else if (a.type === 'price_below') hit = value <= a.threshold;
    else if (a.type === 'pct_above') hit = (q.changePct ?? 0) >= a.threshold;
    else if (a.type === 'pct_below') hit = (q.changePct ?? 0) <= a.threshold;
    db.prepare('UPDATE alerts SET last_value = ? WHERE id = ?').run(value, a.id);
    if (hit) {
      db.prepare('UPDATE alerts SET active = 0, triggered_at = ?, triggered_value = ? WHERE id = ?').run(now, value, a.id);
      triggered.push({ ...mapAlert({ ...a, last_value: value, triggered_at: now, triggered_value: value }), name: q.name || a.name, price: value, changePct: q.changePct });
    }
  }
  if (triggered.length) notifyAlertTriggers(triggered).catch(() => {});
  return { checked: active.length, triggered, at: now };
}
