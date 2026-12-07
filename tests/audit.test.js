import test from 'node:test';
import assert from 'node:assert/strict';
import { auditToCsv } from '../src/analysis/audit.js';

test('审计 CSV：转义逗号、引号与换行', () => {
  const csv = auditToCsv([
    { id: 1, createdAt: '2026-11-17 10:00:00', actor: 'mcp:a', action: 'trade.record', target: '600519', ok: true, payload: { note: 'a,b' }, result: { value: 1 } },
    { id: 2, createdAt: '2026-11-17 10:01:00', actor: 'mcp:b', action: 'alert.add', target: '00700', ok: false, payload: { note: 'he said "ok"' }, result: null },
  ]);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'id,created_at,actor,action,target,ok,payload,result');
  assert.ok(lines[1].includes('""note""'));
  assert.ok(lines[1].includes('a,b'));
  assert.ok(lines[2].includes('he said'));
  assert.ok(lines[2].includes('""note""'));
  assert.equal(lines.length, 3);
});
