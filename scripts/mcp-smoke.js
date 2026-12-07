// MCP stdio 协议冒烟：初始化、列工具、调用行情/研判/市场/证据链/风险。
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const child = spawn(process.execPath, [path.join(ROOT, 'src', 'mcp.js')], {
  cwd: ROOT,
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, MCP_WRITE: '0' },
});
const rl = readline.createInterface({ input: child.stdout });
const pending = new Map();
let nextId = 0;
const timeout = setTimeout(() => {
  console.error('FAIL MCP 超时');
  child.kill();
  process.exit(1);
}, 60000);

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

async function permissionProbe() {
  const proc = spawn(process.execPath, [path.join(ROOT, 'src', 'mcp.js')], {
    cwd: ROOT,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      MCP_WRITE: '0',
      MCP_TOOLS_ALLOW: 'get_quote,search_intel',
      MCP_CLIENT_PERMISSIONS: JSON.stringify({ smoke: ['get_quote'] }),
    },
  });
  const lines = readline.createInterface({ input: proc.stdout });
  const pending2 = new Map();
  let seq = 0;
  lines.on('line', (line) => {
    try {
      const msg = JSON.parse(line);
      if (msg.id && pending2.has(msg.id)) {
        const cb = pending2.get(msg.id);
        pending2.delete(msg.id);
        cb(msg);
      }
    } catch {
      // ignore
    }
  });
  const request2 = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending2.set(id, (msg) => (msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)));
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  try {
    await request2('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
    const list = await request2('tools/list', {});
    assert(list.tools.length === 1 && list.tools[0].name === 'get_quote', `权限过滤异常：${list.tools.map((t) => t.name).join(',')}`);
    const denied = await request2('tools/call', { name: 'get_market_overview', arguments: {} });
    assert(denied.isError === true, '未授权工具应返回错误');
    assert(String(denied.content?.[0]?.text || '').includes('未被该客户端允许'), `错误信息异常：${denied.content?.[0]?.text}`);
    console.log('PASS MCP 权限  allow+client 交集生效，未授权调用被拒绝');
  } finally {
    lines.close();
    proc.kill();
  }
}

try {
  const init = await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
  assert(init.serverInfo.name === 'finance-intel', 'serverInfo 异常');
  notify('notifications/initialized');
  console.log(`PASS initialize  ${init.serverInfo.name} v${init.serverInfo.version}`);

  const list = await request('tools/list', {});
  assert(list.tools.length >= 10, '工具数量不足');
  assert(list.tools.some((t) => t.name === 'get_quote'), '缺少 get_quote');
  assert(list.tools.some((t) => t.name === 'get_audit_log'), '缺少 get_audit_log');
  assert(!list.tools.some((t) => ['record_trade', 'add_alert', 'add_watch'].includes(t.name)), '默认不应暴露写工具');
  console.log(`PASS tools/list  ${list.tools.length} 个工具（默认只读）`);

  const quotes = parseTool(await request('tools/call', { name: 'get_quote', arguments: { symbols: ['600519', '00700', '105.AAPL'] } }));
  assert(quotes.quotes.length === 3, `行情数量 ${quotes.quotes.length}`);
  for (const q of quotes.quotes) assert(q.price > 0, `${q.code} 无价格`);
  console.log(`PASS get_quote  ${quotes.quotes.map((q) => `${q.name} ${q.price}${q.currency}`).join(' / ')}`);

  const brief = parseTool(await request('tools/call', { name: 'get_stock_brief', arguments: { symbol: '600519' } }));
  assert(brief.advice?.composite >= 0, '研判缺失');
  assert(brief.technical?.score >= 0, '技术评分缺失');
  assert(Array.isArray(brief.evidence?.citations), '证据链缺失');
  console.log(`PASS get_stock_brief  综合 ${brief.advice.composite}，证据 ${brief.evidence.count} 条`);

  const market = parseTool(await request('tools/call', { name: 'get_market_overview', arguments: {} }));
  assert(market.regime?.label, '市场风向缺失');
  console.log(`PASS get_market_overview  ${market.regime.label} ${market.regime.score} 分`);

  const ev = parseTool(await request('tools/call', { name: 'get_evidence_chain', arguments: { symbol: '600519', days: 30 } }));
  assert(typeof ev.count === 'number', '证据链 count 缺失');
  assert(ev.graph?.eventChains?.length > 0, '证据图谱缺失');
  console.log(`PASS get_evidence_chain  ${ev.count} 条，引用 ${ev.citations.length} 个，事件链 ${ev.graph.eventChains.length} 组`);

  const evGlobal = parseTool(await request('tools/call', { name: 'get_evidence_chain', arguments: { symbol: '116.00700', days: 180, limit: 5 } }));
  assert(evGlobal.count > 0, '腾讯控股证据为空');
  assert(evGlobal.citations.length > 0, '腾讯控股缺少引用');
  console.log(`PASS get_evidence_chain(港股)  ${evGlobal.count} 条，引用 ${evGlobal.citations.length} 个`);

  const evUS = parseTool(await request('tools/call', { name: 'get_evidence_chain', arguments: { symbol: '105.AAPL', days: 180, limit: 5 } }));
  assert(evUS.count > 0, '苹果证据为空');
  console.log(`PASS get_evidence_chain(美股)  ${evUS.count} 条，引用 ${evUS.citations.length} 个`);

  const filings = parseTool(await request('tools/call', { name: 'get_filings', arguments: { symbol: '105.AAPL', limit: 5 } }));
  assert(Array.isArray(filings.items), '公告解析列表异常');
  console.log(`PASS get_filings  ${filings.items.length} 条已解析`);

  const risk = parseTool(await request('tools/call', { name: 'get_portfolio_risk', arguments: {} }));
  assert(typeof risk.available === 'boolean', '风险接口异常');
  console.log(`PASS get_portfolio_risk  available=${risk.available}`);

  const intel = parseTool(await request('tools/call', { name: 'search_intel', arguments: { query: '黄金', days: 30, limit: 5 } }));
  assert(Array.isArray(intel.items), '情报检索异常');
  console.log(`PASS search_intel  ${intel.items.length} 条`);

  const bt = parseTool(await request('tools/call', { name: 'run_backtest', arguments: { symbol: '600519', days: 500 } }));
  assert(bt.available === true, bt.message || '回测不可用');
  console.log(`PASS run_backtest  ${bt.trades} 次交易，收益 ${bt.totalReturn}%`);

  await permissionProbe();

  console.log('\nMCP 冒烟全部通过');
} catch (err) {
  console.error('FAIL', err.message);
  process.exitCode = 1;
} finally {
  clearTimeout(timeout);
  rl.close();
  child.kill();
}
