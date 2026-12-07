// MCP 写工具冒烟：在临时 DATA_DIR 中验证两步确认、令牌校验与审计，不污染真实账本。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMP = path.join(ROOT, 'data', `mcp-write-test-${Date.now()}`);
fs.mkdirSync(TEMP, { recursive: true });
const child = spawn(process.execPath, [path.join(ROOT, 'src', 'mcp.js')], {
  cwd: ROOT,
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, MCP_WRITE: '1', DATA_DIR: TEMP },
});
const rl = readline.createInterface({ input: child.stdout });
const pending = new Map();
let nextId = 0;
const timeout = setTimeout(() => {
  console.error('FAIL MCP 写工具超时');
  child.kill();
  cleanup();
  process.exit(1);
}, 90000);

function cleanup() {
  clearTimeout(timeout);
  try { rl.close(); } catch {}
  try { child.kill(); } catch {}
  try { fs.rmSync(TEMP, { recursive: true, force: true }); } catch {}
}

rl.on('line', (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    p(msg);
  }
});
child.stderr.on('data', (d) => {
  const s = d.toString().trim();
  if (s && !s.includes('ExperimentalWarning') && !s.includes('SQLite')) console.error('[mcp stderr]', s);
});

function request(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, (msg) => (msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)));
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}
function notify(method, params) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function parseTool(result) {
  assert(!result.isError, result.content?.[0]?.text || '工具返回错误');
  return JSON.parse(result.content[0].text);
}
async function call(name, args) {
  return request('tools/call', { name, arguments: args });
}

try {
  const init = await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'write-smoke', version: '1' } });
  assert(init.serverInfo.version === '0.7.0', '版本异常');
  notify('notifications/initialized');
  const list = await request('tools/list', {});
  assert(list.tools.some((t) => t.name === 'record_trade'), '缺少 record_trade');
  assert(list.tools.some((t) => t.name === 'add_alert'), '缺少 add_alert');
  assert(list.tools.some((t) => t.name === 'add_watch'), '缺少 add_watch');
  console.log(`PASS tools/list  ${list.tools.length} 个工具（MCP_WRITE=1）`);

  const tradeArgs = { code: '600519', side: 'buy', price: 1400, qty: 100, fee: 5, tradeDate: '2026-11-16', note: 'mcp-write-smoke' };
  const preview = parseTool(await call('record_trade', tradeArgs));
  assert(preview.requiresConfirmation === true, '缺少确认步骤');
  assert(preview.token && preview.preview.estimatedAmount === 140005, '预览金额异常');
  const audit1 = parseTool(await call('get_audit_log', { limit: 10 }));
  assert(audit1.items.some((x) => x.action === 'record_trade.preview'), '缺少预览审计');
  assert(!audit1.items.some((x) => x.action === 'trade.record'), '预览阶段不应写入');
  console.log(`PASS 两步确认（预览）  ${preview.preview.name} ${preview.preview.side} ${preview.preview.qty}`);

  const written = parseTool(await call('record_trade', { ...tradeArgs, confirmToken: preview.token }));
  assert(written.ok === true && written.tradeId > 0, '写入失败');
  const replay = await call('record_trade', { ...tradeArgs, confirmToken: preview.token });
  assert(replay.isError === true, '令牌不应可重复使用');
  console.log(`PASS record_trade  交易 #${written.tradeId}，令牌不可重放`);

  const preview2 = parseTool(await call('record_trade', { code: '600519', side: 'buy', price: 1400, qty: 50 }));
  const mismatch = await call('record_trade', { code: '600519', side: 'buy', price: 1400, qty: 60, confirmToken: preview2.token });
  assert(mismatch.isError === true, '参数变更应拒绝确认');
  console.log('PASS 参数变更拒绝确认');

  const alertPreview = parseTool(await call('add_alert', { code: '600519', type: 'price_below', threshold: 1400 }));
  assert(alertPreview.requiresConfirmation, '提醒缺少确认步骤');
  const alert = parseTool(await call('add_alert', { code: '600519', type: 'price_below', threshold: 1400, confirmToken: alertPreview.token }));
  assert(alert.ok && alert.alert.id > 0, '提醒写入失败');

  const watchPreview = parseTool(await call('add_watch', { code: '510300', name: '沪深300ETF' }));
  assert(watchPreview.requiresConfirmation, '自选缺少确认步骤');
  const watch = parseTool(await call('add_watch', { code: '510300', name: '沪深300ETF', confirmToken: watchPreview.token }));
  assert(watch.ok && watch.watch.code === '510300', '自选写入失败');
  console.log('PASS add_alert / add_watch');

  const audit = parseTool(await call('get_audit_log', { limit: 50 }));
  for (const action of ['trade.record', 'alert.add', 'watch.add']) {
    assert(audit.items.some((x) => x.action === action && x.ok), `缺少审计 ${action}`);
  }
  assert(audit.items.filter((x) => x.action === 'trade.record').length >= 1, '交易审计缺失');
  console.log(`PASS 审计日志  ${audit.items.length} 条`);

  console.log('\nMCP 写工具冒烟全部通过（临时数据目录已清理）');
} catch (err) {
  console.error('FAIL', err.message);
  process.exitCode = 1;
} finally {
  cleanup();
}
