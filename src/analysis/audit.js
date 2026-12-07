import { db } from '../db.js';
import { daysAgoBj, safeJson, toBeijing } from '../utils.js';

export function recordAudit({ actor = 'unknown', action, target = '', payload = null, result = null, ok = true }) {
  const r = db
    .prepare('INSERT INTO audit_log(actor, action, target, payload, result, ok, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)')
    .run(
      String(actor).slice(0, 80),
      String(action).slice(0, 80),
      String(target || '').slice(0, 120),
      payload ? JSON.stringify(payload).slice(0, 4000) : null,
      result ? JSON.stringify(result).slice(0, 4000) : null,
      ok ? 1 : 0,
      toBeijing(),
    );
  return Number(r.lastInsertRowid);
}

function mapAudit(r) {
  return {
    id: r.id,
    actor: r.actor,
    action: r.action,
    target: r.target,
    payload: safeJson(r.payload, null),
    result: safeJson(r.result, null),
    ok: Boolean(r.ok),
    createdAt: r.created_at,
  };
}

export function queryAudit({ limit = 50, days = null, action = null, actor = null, ok = null } = {}) {
  const where = [];
  const params = [];
  if (days > 0) {
    where.push('created_at >= ?');
    params.push(daysAgoBj(Number(days)));
  }
  if (action) {
    where.push('action = ?');
    params.push(String(action));
  }
  if (actor) {
    where.push('actor LIKE ?');
    params.push(`%${String(actor)}%`);
  }
  if (ok === true || ok === false) {
    where.push('ok = ?');
    params.push(ok ? 1 : 0);
  }
  const sql = `SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
  params.push(Math.max(1, Math.min(5000, Number(limit) || 50)));
  return db.prepare(sql).all(...params).map(mapAudit);
}

export function listAudit(limit = 50) {
  return queryAudit({ limit });
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function auditToCsv(items = []) {
  const header = ['id', 'created_at', 'actor', 'action', 'target', 'ok', 'payload', 'result'];
  const lines = [header.join(',')];
  for (const item of items) {
    const row = { ...item, created_at: item.createdAt };
    lines.push(header.map((key) => csvCell(row[key])).join(','));
  }
  return lines.join('\r\n');
}

export function exportAudit({ format = 'json', days = null, limit = 5000, action = null, actor = null, ok = null } = {}) {
  const fmt = format === 'csv' ? 'csv' : 'json';
  const items = queryAudit({ limit, days, action, actor, ok });
  const stamp = toBeijing().replace(/[-:]/g, '').replace(' ', '-');
  return {
    format: fmt,
    filename: `audit-${stamp}.${fmt}`,
    count: items.length,
    content: fmt === 'csv' ? auditToCsv(items) : JSON.stringify({ exportedAt: toBeijing(), count: items.length, items }, null, 2),
  };
}

/** 仅删除早于指定天数的审计记录；调用方必须显式传 days。 */
export function pruneAudit({ olderThanDays } = {}) {
  const days = Number(olderThanDays);
  if (!(days >= 1)) throw new Error('olderThanDays 必须是 >=1 的天数');
  const cutoff = daysAgoBj(days);
  const r = db.prepare('DELETE FROM audit_log WHERE created_at < ?').run(cutoff);
  return { deleted: Number(r.changes || 0), cutoff };
}
