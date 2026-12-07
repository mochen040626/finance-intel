// 审计导出：默认只导出，不删除；--prune-days=N 才会清理更早记录。
// 用法：node scripts/audit-export.js [--format=csv|json] [--days=30] [--limit=5000] [--prune-days=180] [--out=path]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportAudit, pruneAudit } from '../src/analysis/audit.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...rest] = a.replace(/^--/, '').split('=');
    return [k, rest.join('=') || '1'];
  }),
);

const format = args.format === 'csv' ? 'csv' : 'json';
const days = args.days ? Number(args.days) : null;
const limit = args.limit ? Number(args.limit) : 5000;
const out = exportAudit({
  format,
  days,
  limit,
  action: args.action || null,
  actor: args.actor || null,
  ok: args.ok === undefined ? null : args.ok === '1',
});
const dir = path.join(ROOT, 'data', 'audit-exports');
fs.mkdirSync(dir, { recursive: true });
const file = args.out ? path.resolve(ROOT, args.out) : path.join(dir, out.filename);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, out.content, 'utf8');
console.log(`导出 ${out.count} 条 → ${file}（${Buffer.byteLength(out.content)} 字节，${format.toUpperCase()}）`);
if (args['prune-days']) {
  const pruned = pruneAudit({ olderThanDays: Number(args['prune-days']) });
  console.log(`清理：删除 ${pruned.deleted} 条早于 ${pruned.cutoff} 的审计记录`);
}
