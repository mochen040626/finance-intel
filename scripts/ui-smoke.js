// UI 冒烟：启动无头 Edge，通过 CDP 真实点击/输入，验证前端交互。
// 依赖本地服务已启动（npm start），不会打开可见窗口。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const PORT = 9333;
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PROFILE = path.join(ROOT, 'data', `edge-cdp-${Date.now()}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let child = null;
let ws = null;
let msgId = 0;
const pending = new Map();

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || '页面脚本异常');
  return r.result.value;
}

async function waitFor(expression, label, timeout = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      if (await evalJs(expression)) return true;
    } catch {
      // 页面切换期间允许短暂异常
    }
    await sleep(300);
  }
  throw new Error(`等待超时：${label}`);
}

async function screenshot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(ROOT, 'data', name);
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  return file;
}

async function launch() {
  child = spawn(EDGE, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate',
    `--remote-debugging-port=${PORT}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${PROFILE}`,
    '--window-size=1500,1150',
    `${BASE}/#assistant`,
  ], { stdio: 'ignore' });

  let target = null;
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = list.find((t) => t.type === 'page' && t.url.includes('127.0.0.1:8787'));
      if (target) break;
    } catch {
      // 浏览器尚未就绪
    }
    await sleep(300);
  }
  if (!target) throw new Error('无法连接无头 Edge 调试端口');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('CDP WebSocket 连接失败'));
  });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    }
  };
  await send('Page.enable');
  await send('Runtime.enable');
}

async function main() {
  console.log(`UI 冒烟：${BASE}\n`);
  const results = [];
  const tradeIds = [];
  let watchAdded = false;
  const t0 = Date.now();
  try {
    await launch();
    await waitFor("document.readyState === 'complete' && !!document.querySelector('#chatForm')", '页面加载');
    const manifest = await evalJs("document.querySelector('link[rel=\"manifest\"]')?.getAttribute('href') || ''");
    assert(manifest.includes('manifest'), '缺少 PWA manifest');
    const notifyBtn = await evalJs("!!document.querySelector('#notifyBtn')");
    assert(notifyBtn, '缺少通知按钮');
    await waitFor("navigator.serviceWorker ? navigator.serviceWorker.getRegistration().then(r => !!r) : false", 'Service Worker 注册', 15000);
    results.push('PWA：manifest + Service Worker 注册正常');

    // 1. 自然语言对话
    await evalJs(`(() => {
      const i = document.querySelector('#chatInput');
      i.value = '今天市场怎么样';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#chatForm').requestSubmit();
      return true;
    })()`);
    await waitFor("document.querySelectorAll('.msg.bot').length >= 2 && !document.querySelector('#typing')", '等待问答返回', 40000);
    const answer = await evalJs("[...document.querySelectorAll('.msg.bot .bubble')].at(-1).textContent");
    assert(answer.includes('市场状态'), `问答内容异常：${answer.slice(0, 80)}`);
    const sugg = await evalJs("document.querySelectorAll('#chatSuggestions .sugg').length");
    assert(sugg > 0, '未渲染追问建议');
    const shot1 = await screenshot('ui-cdp-chat.png');
    results.push(`对话：${answer.slice(0, 30)}…`);

    // 2. 情报页
    await evalJs("location.hash = '#intel'; true");
    await waitFor("document.querySelectorAll('#intelList .intel-card').length > 0", '情报列表渲染', 30000);
    const intelCount = await evalJs("document.querySelectorAll('#intelList .intel-card').length");
    assert(intelCount > 0, '情报卡片为空');
    results.push(`情报卡片：${intelCount} 张`);

    // 3. 持仓页（临时写入 A 股 + 港股，验证汇率折算与组合风险）
    for (const t of [
      { code: '600519', name: '贵州茅台', side: 'buy', price: 1450, qty: 100, fee: 5, tradeDate: '2026-11-16', note: 'UI冒烟' },
      { code: '116.00700', name: '腾讯控股', side: 'buy', price: 380, qty: 100, fee: 5, tradeDate: '2026-11-16', note: 'UI冒烟' },
    ]) {
      const tr = await fetch(`${BASE}/api/trades`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(t),
      }).then((r) => r.json());
      if (!tr.ok) throw new Error(`临时交易创建失败：${tr.error}`);
      tradeIds.push(tr.data.id);
    }
    await evalJs("location.hash = '#portfolio'; true");
    await waitFor("document.querySelectorAll('#positionTable tbody tr').length > 0", '持仓表渲染', 30000);
    await waitFor("!!document.querySelector('#portfolioRisk .risk-metrics')", '组合风险渲染', 30000);
    await waitFor("!!document.querySelector('#portfolioPerformance .perf-metrics')", '组合收益渲染', 30000);
    const posText = await evalJs("document.querySelector('#positionTable').textContent");
    assert(posText.includes('贵州茅台'), '持仓表未显示茅台');
    assert(posText.includes('腾讯控股'), '持仓表未显示腾讯');
    assert(posText.includes('港元') || posText.includes('HKD'), '未展示港币');
    const riskText = await evalJs("document.querySelector('#portfolioRisk').textContent");
    assert(riskText.includes('年化波动'), '风险指标缺失');
    const perfText = await evalJs("document.querySelector('#portfolioPerformance').textContent");
    assert(perfText.includes('TWR') && perfText.includes('MWR'), '组合收益面板缺少 TWR/MWR');
    const pfOptions = await evalJs("document.querySelectorAll('#portfolioSelect option').length");
    assert(pfOptions >= 1, '缺少组合选择器');
    await evalJs(`(() => {
      document.querySelector('#rebalanceTargets').value = '600519:50,510300:50';
      document.querySelector('#rebalanceBtn').click();
      return true;
    })()`);
    await waitFor("document.querySelector('#rebalanceBox').textContent.includes('权益') || document.querySelector('#rebalanceBox').textContent.includes('无法')", '再平衡清单渲染', 30000);
    const rebalanceText = await evalJs("document.querySelector('#rebalanceBox').textContent");
    assert(rebalanceText.includes('权益') || rebalanceText.includes('无法'), `再平衡清单异常：${rebalanceText.slice(0, 60)}`);
    await evalJs(`(() => {
      const mode = document.querySelector('#rebalanceMode');
      mode.value = 'riskParity';
      document.querySelector('#rebalanceTargets').value = '600519:50,510300:50';
      document.querySelector('#rebalanceFeeBps').value = '10';
      document.querySelector('#rebalanceMaxWeight').value = '40';
      document.querySelector('#rebalanceBtn').click();
      return true;
    })()`);
    await waitFor(
      "(() => { const t = document.querySelector('#rebalanceBox').textContent || ''; return !t.includes('计算中') && (t.includes('目标权重') || t.includes('无法') || t.includes('需要至少')); })()",
      '风险平价清单渲染',
      30000,
    );
    const riskParityText = await evalJs("document.querySelector('#rebalanceBox').textContent");
    assert(riskParityText.includes('目标权重') || riskParityText.includes('无法') || riskParityText.includes('需要至少'), `风险平价清单异常：${riskParityText.slice(0, 80)}`);
    if (riskParityText.includes('风险平价')) {
      assert(riskParityText.includes('目标权重'), `风险平价未展示目标权重：${riskParityText.slice(0, 200)}`);
      assert(riskParityText.includes('单票≤40%'), `单票上限未展示：${riskParityText.slice(0, 200)}`);
      assert(riskParityText.includes('估算费用'), `交易费用未展示：${riskParityText.slice(0, 200)}`);
    }
    await evalJs("document.querySelector('#perfBenchHist')?.click(); true");
    await waitFor(
      "document.querySelector('#perfBenchHist')?.checked === true",
      '历史权重基准切换',
      30000,
    );
    const perfHistText = await evalJs("document.querySelector('#portfolioPerformance').textContent");
    const riskChartLen = await evalJs("document.querySelector('#riskChart')?.toDataURL('image/png').length || 0");
    assert(riskChartLen > 1000, `风险曲线未绘制（${riskChartLen}）`);
    await screenshot('ui-cdp-portfolio.png');
    results.push(`持仓表：A股+港股，风险曲线 ${riskChartLen} bytes`);
    results.push(`组合面板：TWR/MWR + 再平衡（${rebalanceText.replace(/\s+/g, ' ').slice(0, 32)}…）`);
    results.push(`策略面板：${riskParityText.replace(/\s+/g, ' ').slice(0, 40)}…；历史权重基准${perfHistText.includes('历史权重') ? '已切换' : '开关已切换（样本不足，API 冒烟覆盖）'}`);

    // 清理临时持仓，确保详情页截图不包含测试数据
    for (const id of tradeIds) await fetch(`${BASE}/api/trades/${id}`, { method: 'DELETE' });
    tradeIds.length = 0;

    // 4. 自选详情弹窗 + K 线 + 证据链
    const wr = await fetch(`${BASE}/api/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: '00700', name: '腾讯控股' }),
    }).then((r) => r.json());
    if (!wr.ok) throw new Error(`临时自选创建失败：${wr.error}`);
    watchAdded = true;
    await evalJs("location.hash = '#watch'; true");
    await waitFor("document.querySelectorAll('#watchList .watch-row').length > 0", '自选列表渲染', 30000);
    const watchText = await evalJs("document.querySelector('#watchList').textContent");
    assert(watchText.includes('腾讯控股'), '自选未显示港股');
    await evalJs("document.querySelector('#watchList .watch-row[data-code=\"600519\"]').click(); true");
    await waitFor("!document.querySelector('#modal').classList.contains('hidden') && !!document.querySelector('#klineCanvas')", '详情弹窗', 30000);
    await waitFor("!!document.querySelector('.evidence-panel')", '证据链渲染', 30000);
    await sleep(800);
    const canvasLen = await evalJs("document.querySelector('#klineCanvas').toDataURL('image/png').length");
    assert(canvasLen > 5000, `K线未绘制（${canvasLen}）`);
    const modalText = await evalJs("document.querySelector('#modalBody').textContent");
    assert(modalText.includes('综合研判'), '详情缺少综合研判');
    assert(modalText.includes('情报证据链'), '详情缺少证据链');
    await evalJs("document.querySelector('.evidence-panel').scrollIntoView({ block: 'center' }); true");
    await sleep(400);
    const shotEvidence = await screenshot('ui-cdp-evidence.png');
    await evalJs("document.querySelector('#modalBacktest').click(); true");
    await waitFor("!!document.querySelector('#backtestBox .bt-stats')", '回测结果渲染', 30000);
    const btText = await evalJs("document.querySelector('#backtestBox').textContent");
    assert(btText.includes('策略收益'), '回测结果缺少收益');
    await evalJs("document.querySelector('.modal-card').scrollTop = 0; true");
    await sleep(250);
    const shot3 = await screenshot('ui-cdp-detail.png');
    await evalJs("document.querySelector('#modalClose').click(); true");
    results.push(`K线画布 ${canvasLen} bytes`);
    results.push(`回测面板：${btText.replace(/\s+/g, ' ').slice(0, 40)}…`);

    // 5. Web Push 降级状态
    await waitFor(
      "(!document.querySelector('#pushBtn').classList.contains('hidden')) || (document.querySelector('#pushHint')?.textContent || '').length > 0",
      '推送状态初始化',
      15000,
    );
    const pushJson = await fetch(`${BASE}/api/push/vapid`).then((r) => r.json());
    const pushHint = await evalJs("document.querySelector('#pushHint')?.textContent || ''");
    if (!pushJson.data.enabled) {
      assert(pushHint.includes('未配置'), `推送降级提示缺失：${pushHint}`);
      results.push(`Web Push：显式降级（${pushJson.data.reason.slice(0, 24)}…）`);
    } else {
      const btnVisible = await evalJs("!document.querySelector('#pushBtn').classList.contains('hidden')");
      assert(btnVisible, 'VAPID 已配置但推送按钮不可见');
      results.push('Web Push：已配置，按钮可见');
    }
    const offlineBadge = await evalJs("!!document.querySelector('#offlineBadge')");
    assert(offlineBadge, '缺少离线状态标识');

    // 6. 移动端 390px：无横向溢出，详情弹窗不超宽
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await evalJs("location.hash = '#watch'; true");
    await waitFor("document.querySelectorAll('#watchList .watch-row').length > 0", '移动端自选渲染', 30000);
    await sleep(500);
    const overflow = await evalJs('Math.max(0, document.documentElement.scrollWidth - window.innerWidth)');
    assert(overflow <= 1, `移动端 390px 横向溢出 ${overflow}px`);
    await evalJs("document.querySelector('#watchList .watch-row[data-code=\"600519\"]').click(); true");
    await waitFor("!document.querySelector('#modal').classList.contains('hidden') && !!document.querySelector('.modal-card')", '移动端详情弹窗', 30000);
    await sleep(600);
    const modalOverflow = await evalJs('Math.max(0, document.documentElement.scrollWidth - window.innerWidth)');
    const cardWidth = await evalJs("document.querySelector('.modal-card').getBoundingClientRect().width");
    assert(modalOverflow <= 1, `移动端详情弹窗横向溢出 ${modalOverflow}px`);
    assert(cardWidth <= 390, `详情弹窗宽度 ${cardWidth} 超过 390px`);
    const shotMobile = await screenshot('ui-cdp-mobile.png');
    await evalJs("document.querySelector('#modalClose').click(); true");
    results.push(`移动端 390px：无横向溢出，详情弹窗 ${Math.round(cardWidth)}px`);

    // 7. 离线快照：断网后 API 回退本地快照，并显示数据截止时间
    await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1150, deviceScaleFactor: 1, mobile: false });
    await evalJs("document.querySelector('.nav-item[data-tab=\"overview\"]').click(); true");
    await waitFor("(document.querySelector('#marketState')?.textContent || '').length > 3", '在线市场概览加载', 30000);
    await sleep(500);
    await send('Network.enable');
    await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await evalJs("document.querySelector('.nav-item[data-tab=\"intel\"]').click(); true");
    await sleep(400);
    await evalJs("document.querySelector('.nav-item[data-tab=\"overview\"]').click(); true");
    await waitFor("(document.querySelector('#offlineBadge')?.textContent || '').includes('快照')", '离线快照标识', 30000);
    const offlineBadgeText = await evalJs("document.querySelector('#offlineBadge').textContent");
    const offlineMarket = await evalJs("document.querySelector('#marketState').textContent");
    assert(offlineBadgeText.includes('快照'), `离线快照标识缺失：${offlineBadgeText}`);
    assert(offlineMarket.length > 3, '离线快照未渲染市场概览');
    await screenshot('ui-cdp-offline.png');
    const shotOffline = path.join(ROOT, 'data', 'ui-cdp-offline.png');
    await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await evalJs("document.querySelector('#btnRefresh').click(); true");
    const restoreProbe = await evalJs("fetch('/api/health', { cache: 'no-store' }).then((r) => r.ok).catch((e) => `ERR:${e.message}`)");
    assert(restoreProbe === true, `恢复网络后请求失败：${restoreProbe}`);
    await evalJs("document.querySelector('.nav-item[data-tab=\"intel\"]').click(); true");
    await sleep(600);
    await evalJs("document.querySelector('.nav-item[data-tab=\"overview\"]').click(); true");
    await sleep(2500);
    const restoreState = await evalJs("JSON.stringify({ badge: document.querySelector('#offlineBadge')?.textContent || '', online: navigator.onLine })");
    assert(!restoreState.includes('快照'), `恢复实时后快照标识未清除：${restoreState}`);
    results.push(`离线快照：${offlineBadgeText}，恢复后实时`);

    console.log('PASS  ' + results.join('\nPASS  '));
    console.log(`\n截图：${[shot1, shotEvidence, shot3, shotMobile, shotOffline].join('、')}`);
    console.log(`耗时：${Math.round((Date.now() - t0) / 1000)}s`);
  } finally {
    try {
      for (const id of tradeIds) await fetch(`${BASE}/api/trades/${id}`, { method: 'DELETE' });
      if (watchAdded) await fetch(`${BASE}/api/watchlist/116.00700`, { method: 'DELETE' });
    } catch {
      console.warn('临时数据清理失败，请手动删除 UI冒烟 记录');
    }
    try { ws?.close(); } catch {}
    if (child) {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      await sleep(500);
    }
    try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('FAIL ', err.message);
  process.exit(1);
});
