const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const state = {
  config: null,
  market: null,
  currentTab: 'overview',
  chat: [],
  llmEnabled: false,
  push: null,
  swRegistration: null,
  portfolios: [],
  portfolioId: Number(localStorage.getItem('fi.portfolioId')) || 1,
  benchmarkMode: localStorage.getItem('fi.benchmarkMode') === 'historical' ? 'historical' : 'current',
  snapshotAt: '',
  intelSeenAt: localStorage.getItem('fi.intelSeenAt') || '',
};

const KIND_LABEL = { news: '新闻', live: '快讯', announcement: '公告', report: '研报' };
const ALERT_LABEL = { price_above: '价格突破', price_below: '价格跌破', pct_above: '涨幅超过', pct_below: '跌幅超过' };
const CUR_UNIT = { CNY: '元', HKD: '港元', USD: '美元' };
const CUR_SIGN = { CNY: '¥', HKD: 'HK$', USD: '$' };

function unitOf(currency) {
  return CUR_UNIT[currency] || '元';
}
function priceLabel(v, currency) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  const sign = CUR_SIGN[currency] || '';
  return currency && currency !== 'CNY' ? `${sign} ${fmt(v)}` : fmt(v);
}
function codeOf(row) {
  return row?.displayCode || row?.code || '';
}
function isSymbol(s) {
  const v = String(s || '').trim();
  return /^\d{6}$/.test(v) || /^\d{5}$/.test(v) || /^\d{1,3}\.[A-Za-z0-9.\-]+$/.test(v) || /^[A-Za-z][A-Za-z0-9.\-]{0,9}$/.test(v);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function fmt(v, d = 2) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
  return Number(v).toFixed(d);
}
function fmtPct(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}
function clsOf(v) {
  if (!Number.isFinite(Number(v))) return 'flat';
  return Number(v) > 0 ? 'up' : Number(v) < 0 ? 'down' : 'flat';
}
function fmtMoney(v) {
  if (!Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  const a = Math.abs(n);
  if (a >= 1e8) return `${(n / 1e8).toFixed(2)}亿`;
  if (a >= 1e4) return `${(n / 1e4).toFixed(1)}万`;
  return n.toFixed(0);
}
function fmtTime(s) {
  if (!s) return '—';
  return String(s).slice(5, 16);
}
function safeUrl(u) {
  if (!u) return '';
  try {
    const x = new URL(String(u), location.origin);
    return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : '';
  } catch {
    return '';
  }
}
function sentiLabel(v) {
  if (v >= 0.25) return '偏多';
  if (v <= -0.25) return '偏空';
  return '中性';
}
function sentiClass(v) {
  if (v >= 0.25) return 'up';
  if (v <= -0.25) return 'down';
  return 'flat';
}

let toastTimer;
function toast(msg, isErr = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast${isErr ? ' err' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

let alertSeenAt = '';
function notificationAvailable() {
  return 'Notification' in window;
}
function updateNotifyButton() {
  const b = $('#notifyBtn');
  if (!b) return;
  if (!notificationAvailable()) {
    b.classList.add('hidden');
    return;
  }
  if (Notification.permission === 'granted') {
    b.textContent = '通知已开启';
    b.disabled = true;
  } else if (Notification.permission === 'denied') {
    b.textContent = '通知被浏览器拒绝';
    b.disabled = true;
  } else {
    b.textContent = '开启通知';
    b.disabled = false;
  }
}
async function enableNotifications() {
  if (!notificationAvailable()) return toast('当前浏览器不支持通知', true);
  const permission = await Notification.requestPermission();
  updateNotifyButton();
  if (permission === 'granted') {
    new Notification('理财情报助手', { body: '提醒触发时会在这里通知你', icon: '/icon.svg' });
    toast('通知已开启');
  } else {
    toast('未开启通知，可在浏览器站点设置中修改', true);
  }
}
function notifyUser(title, body) {
  if (!notificationAvailable() || Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body, icon: '/icon.svg', tag: 'finance-alert' });
  } catch {
    // 部分环境不允许页面直接创建通知
  }
}

function base64UrlToUint8Array(base64Url) {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function refreshPushButton() {
  const btn = $('#pushBtn');
  const hint = $('#pushHint');
  if (!btn) return;
  if (!state.push?.enabled) {
    btn.classList.add('hidden');
    if (hint) hint.textContent = state.push?.reason ? '后台推送未配置（仅页面通知）' : '';
    return;
  }
  btn.classList.remove('hidden');
  if (hint) hint.textContent = '';
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    btn.textContent = '浏览器不支持后台推送';
    btn.disabled = true;
    return;
  }
  try {
    const reg = state.swRegistration || (await navigator.serviceWorker.ready);
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      btn.textContent = '后台推送已开启';
      btn.disabled = true;
    } else if (Notification.permission === 'denied') {
      btn.textContent = '通知被拒绝';
      btn.disabled = true;
    } else {
      btn.textContent = '开启后台推送';
      btn.disabled = false;
    }
  } catch {
    btn.textContent = '开启后台推送';
    btn.disabled = false;
  }
}

async function initPush() {
  try {
    state.push = await api('/api/push/vapid');
  } catch {
    state.push = { enabled: false, reason: '推送状态不可用' };
  }
  await refreshPushButton();
}

async function enablePush(force = false) {
  if (!state.push?.enabled) return toast(state.push?.reason || '后台推送未配置：需要 VAPID 密钥', true);
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return toast('当前浏览器不支持后台推送', true);
  try {
    const reg = state.swRegistration || (await navigator.serviceWorker.ready);
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') return toast('未获得通知权限', true);
    let sub = await reg.pushManager.getSubscription();
    if (!sub || force) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToUint8Array(state.push.publicKey),
      });
    }
    await api('/api/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub }) });
    toast('后台推送已开启');
    const btn = $('#pushBtn');
    if (btn) {
      btn.textContent = '后台推送已开启';
      btn.disabled = true;
    }
  } catch (err) {
    toast(`后台推送开启失败：${err.message}`, true);
  }
}

function updateOfflineBadge() {
  const badge = $('#offlineBadge');
  if (!badge) return;
  if (!navigator.onLine) {
    badge.textContent = state.snapshotAt ? `离线快照 · ${fmtTime(state.snapshotAt)}` : '离线';
    badge.classList.remove('hidden');
    return;
  }
  if (state.snapshotAt) {
    badge.textContent = `快照 · ${fmtTime(state.snapshotAt)}`;
    badge.classList.remove('hidden');
    return;
  }
  badge.textContent = '';
  badge.classList.add('hidden');
}

function initNetworkStatus() {
  updateOfflineBadge();
  window.addEventListener('offline', () => {
    updateOfflineBadge();
    toast('网络已断开，行情与情报不会更新', true);
  });
  window.addEventListener('online', () => {
    updateOfflineBadge();
    toast('网络已恢复');
  });
}

async function initAlertWatcher() {
  try {
    const rows = await api('/api/alerts');
    alertSeenAt = rows.map((a) => a.triggeredAt).filter(Boolean).sort().pop() || '';
  } catch {
    alertSeenAt = '';
  }
  setInterval(async () => {
    try {
      const rows = await api('/api/alerts');
      const hits = rows.filter((a) => a.triggeredAt && a.triggeredAt > alertSeenAt);
      if (!hits.length) return;
      alertSeenAt = hits.map((a) => a.triggeredAt).sort().pop();
      for (const h of hits.slice(0, 3)) {
        const unit = h.type.startsWith('pct') ? '%' : ` ${unitOf(h.currency)}`;
        const text = `${h.name || h.code} ${ALERT_LABEL[h.type]} ${h.threshold}${unit}，当前 ${fmt(h.triggeredValue)}`;
        toast(`提醒触发：${text}`);
        notifyUser('理财提醒', text);
      }
      if (state.currentTab === 'watch') loadAlerts();
    } catch {
      // 忽略轮询失败
    }
  }, 60000);
}

async function api(path, opts = {}) {
  const method = String(opts.method || 'GET').toUpperCase();
  const cacheable = method === 'GET' && !/^\/api\/(ask|refresh|push|audit\/(export)|stock\/|kline|search)/.test(path);
  try {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.ok === false) throw new Error(json.error || `请求失败（${res.status}）`);
    if (cacheable) saveSnapshot(path, json.data);
    if (state.snapshotAt) {
      state.snapshotAt = '';
      updateOfflineBadge();
    }
    return json.data;
  } catch (err) {
    if (cacheable) {
      const snap = loadSnapshot(path);
      if (snap) {
        state.snapshotAt = snap.at;
        updateOfflineBadge();
        const now = Date.now();
        if (!snapToastAt || now - snapToastAt > 10000) {
          snapToastAt = now;
          toast(`使用本地快照（${fmtTime(snap.at)}），数据可能已过期`, true);
        }
        return snap.data;
      }
    }
    throw err;
  }
}

let snapToastAt = 0;
const SNAPSHOT_PREFIX = 'fi.snapshot:';
const SNAPSHOT_MAX_BYTES = 250000;
const SNAPSHOT_MAX_KEYS = 24;

function snapshotPayload(path, data) {
  if (path.startsWith('/api/intel')) {
    return { ...data, rows: (data.rows || []).slice(0, 40) };
  }
  if (path.startsWith('/api/filings')) return { ...data, items: (data.items || []).slice(0, 30) };
  return data;
}

function saveSnapshot(path, data) {
  try {
    const payload = snapshotPayload(path, data);
    const at = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
    const text = JSON.stringify({ at, data: payload });
    if (text.length > SNAPSHOT_MAX_BYTES) return;
    localStorage.setItem(SNAPSHOT_PREFIX + path, text);
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(SNAPSHOT_PREFIX)) keys.push(k);
    }
    if (keys.length > SNAPSHOT_MAX_KEYS) {
      for (const k of keys.slice(0, keys.length - SNAPSHOT_MAX_KEYS)) localStorage.removeItem(k);
    }
  } catch {
    // 本地存储已满或被禁用时忽略快照
  }
}

function loadSnapshot(path) {
  try {
    const raw = localStorage.getItem(SNAPSHOT_PREFIX + path);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return obj?.data ? obj : null;
  } catch {
    return null;
  }
}

/* ---------------- navigation ---------------- */
function switchTab(tab) {
  state.currentTab = tab;
  if (location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.tab').forEach((s) => s.classList.toggle('active', s.id === `tab-${tab}`));
  if (tab === 'intel') {
    loadIntel();
    $('#intelDot').classList.add('hidden');
    localStorage.setItem('fi.intelSeenAt', new Date().toISOString());
  }
  if (tab === 'watch') loadWatch();
  if (tab === 'portfolio') loadPortfolio();
  if (tab === 'assistant') {
    setTimeout(() => $('#chatInput').focus(), 50);
    scrollChat();
  }
}

/* ---------------- overview ---------------- */
async function loadOverview() {
  try {
    const [m, intel] = await Promise.all([
      api('/api/market/overview'),
      api('/api/intel?days=1&minImportance=0.55&limit=8').catch(() => ({ rows: [] })),
    ]);
    state.market = m;
    renderMarket(m);
    renderIndexGrid(m.indices || []);
    renderSectors(m.sectors || {});
    renderTopIntel(intel.rows || []);
    updateTopbar(m);
  } catch (err) {
    $('#marketState').innerHTML = `<span class="live-dot" style="background:var(--warn);box-shadow:0 0 9px var(--warn)"></span><span>${esc(err.message)}</span>`;
  }
}

function renderMarket(m) {
  const r = m.regime || { label: '—', score: 50, reasons: [] };
  const color = r.score >= 62 ? 'var(--up)' : r.score <= 38 ? 'var(--down)' : 'var(--gold)';
  $('#regimeLabel').textContent = r.label;
  $('#regimeLabel').style.color = color;
  $('#regimeScore').textContent = `${r.score} 分`;
  $('#gauge').style.setProperty('--p', `${r.score}%`);
  $('#gauge').style.setProperty('--gauge', color);
  $('#gaugeValue').textContent = r.score;
  $('#gaugeValue').style.color = color;
    const idx = (m.indices || []).slice(0, 4).map((i) => `${i.name} ${fmtPct(i.changePct)}`).join('，');
  const breadth = m.breadth ? `上涨 ${m.breadth.up} 家 / 下跌 ${m.breadth.down} 家` : '';
  $('#regimeSummary').textContent = `${idx}${breadth ? `；${breadth}` : ''}；近24小时情报 ${m.newsCount ?? 0} 条，情绪${sentiLabel(m.newsSentiment ?? 0)}。`;
  $('#regimeReasons').innerHTML = (r.reasons || []).map((x) => `<span class="chip">${esc(x)}</span>`).join('');
}

function renderIndexGrid(indices) {
  const grid = $('#indexGrid');
  grid.innerHTML = indices.map((i, n) => `
    <div class="index-card">
      <div class="index-top"><span class="index-name">${esc(i.name)}</span><span class="index-chg ${clsOf(i.changePct)}">${fmtPct(i.changePct)}</span></div>
      <div class="index-val">${fmt(i.price)}</div>
      <canvas data-spark="${n}" height="34"></canvas>
    </div>`).join('');
  indices.forEach((i, n) => {
    const c = grid.querySelector(`canvas[data-spark="${n}"]`);
    drawSpark(c, i.spark || [], clsOf(i.changePct) === 'down' ? '#2fd08a' : '#ff5d5d');
  });
}

function renderSectors(sectors) {
  const note = sectors.note || (sectors.inflow?.length ? '按净流入排序' : '');
  $('#sectorNote').textContent = note;
  const inflow = (sectors.inflow || []).slice(0, 6);
  const outflow = (sectors.outflow || []).slice(0, 6);
  if (!inflow.length && !outflow.length && sectors.perfTop?.length) {
    const perf = [...sectors.perfTop];
    const max = Math.max(1, ...perf.map((x) => Math.abs(x.changePct || 0)), ...(sectors.perfBottom || []).map((x) => Math.abs(x.changePct || 0)));
    const row = (s, dir) => `
      <div class="flow-row" title="${esc(s.name)} ${esc(s.leaderName || '')} 成交 ${fmtMoney(s.amount)}">
        <span class="flow-name">${esc(s.name)}</span>
        <span class="flow-track"><span class="flow-bar ${s.changePct >= 0 ? 'in' : 'out'}" style="width:${Math.min(100, (Math.abs(s.changePct || 0) / max) * 100)}%"></span></span>
        <span class="flow-amt ${clsOf(s.changePct)}">${fmtPct(s.changePct)}</span>
      </div>`;
    $('#sectorFlows').innerHTML = `
      <div class="flow-group"><h4>行业领涨</h4>${(sectors.perfTop || []).slice(0, 6).map((s) => row(s, 'in')).join('')}</div>
      <div class="flow-group"><h4>行业领跌</h4>${(sectors.perfBottom || []).slice(0, 6).map((s) => row(s, 'out')).join('')}</div>`;
    return;
  }
  const max = Math.max(1, ...inflow.map((x) => Math.abs(x.mainNetInflow || 0)), ...outflow.map((x) => Math.abs(x.mainNetInflow || 0)));
  const row = (s, dir) => `
    <div class="flow-row" title="${esc(s.name)} 净流入 ${fmtMoney(s.mainNetInflow)}">
      <span class="flow-name">${esc(s.name)}</span>
      <span class="flow-track"><span class="flow-bar ${dir}" style="width:${Math.min(100, (Math.abs(s.mainNetInflow || 0) / max) * 100)}%"></span></span>
      <span class="flow-amt ${dir === 'in' ? 'up' : 'down'}">${fmtMoney(s.mainNetInflow)}</span>
    </div>`;
  $('#sectorFlows').innerHTML = `
    <div class="flow-group"><h4>主力净流入</h4>${inflow.map((s) => row(s, 'in')).join('') || '<div class="empty">暂无数据</div>'}</div>
    <div class="flow-group"><h4>主力净流出</h4>${outflow.map((s) => row(s, 'out')).join('') || '<div class="empty">暂无数据</div>'}</div>`;
}

function renderTopIntel(rows) {
  if (!rows.length) {
    $('#topIntel').innerHTML = '<div class="empty">暂时没有高重要度情报，点击「刷新数据」采集。</div>';
    return;
  }
  $('#topIntel').innerHTML = `<div class="intel-mini">${rows.map((r) => `
    <div class="intel-mini-row" data-url="${esc(safeUrl(r.url))}" data-code="${esc(r.symbols?.[0]?.code || '')}">
      <span class="badge-imp">${(r.importance ?? 0).toFixed(2)}</span>
      <div>
        <div class="intel-mini-title">${esc(r.title)}</div>
        <div class="intel-mini-meta">${esc(r.source || '')} · ${fmtTime(r.publishedAt)} · <span class="${sentiClass(r.sentiment)}">${sentiLabel(r.sentiment)}</span></div>
      </div>
    </div>`).join('')}</div>`;
  $$('#topIntel .intel-mini-row').forEach((el) => {
    el.addEventListener('click', () => {
      if (el.dataset.code) openDetail(el.dataset.code);
      else if (el.dataset.url) window.open(el.dataset.url, '_blank', 'noopener');
    });
  });
}

async function loadWatchQuick() {
  const box = $('#watchQuick');
  try {
    const rows = await api('/api/watchlist?signals=1');
    if (!rows.length) {
      box.innerHTML = '<div class="empty">自选为空。到「自选与提醒」添加关注标的。</div>';
      return;
    }
    box.innerHTML = rows.slice(0, 5).map((r) => `
      <div class="wq-card" data-code="${esc(r.code)}">
        <div class="wq-name">${esc(r.name)}</div>
        <div class="wq-price ${clsOf(r.changePct)}">${priceLabel(r.price, r.currency)}</div>
        <div class="wq-meta"><span class="${clsOf(r.changePct)}">${fmtPct(r.changePct)}</span><span>${r.intel?.count ?? 0} 条情报</span></div>
        <div class="wq-score"><span>技术 ${r.signal?.score ?? '—'}</span><span class="score-bar"><i style="width:${Math.max(2, r.signal?.score ?? 0)}%"></i></span></div>
      </div>`).join('');
    $$('#watchQuick .wq-card').forEach((el) => el.addEventListener('click', () => openDetail(el.dataset.code)));
  } catch (err) {
    box.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

function updateTopbar(m) {
  const sh = (m.indices || []).find((i) => i.code === '000001') || (m.indices || [])[0];
  const open = isMarketOpen();
  $('#marketState').innerHTML = `<span class="live-dot" style="background:${open ? 'var(--down)' : 'var(--faint)'};box-shadow:0 0 9px ${open ? 'var(--down)' : 'var(--faint)'}"></span>
    <span>${open ? '交易中' : '已收盘'}</span><span class="muted">·</span>
    <span>上证 ${fmt(sh?.price)} <span class="${clsOf(sh?.changePct)}">${fmtPct(sh?.changePct)}</span></span>
    <span class="muted">·</span><span>${m.updatedAt?.slice(11, 16) || ''} 更新</span>`;
  if (m.newsCount > 0) $('#intelDot').classList.remove('hidden');
}

function isMarketOpen() {
  const now = new Date(Date.now() + (new Date().getTimezoneOffset() + 480) * 60000);
  const day = now.getUTCDay();
  const m = now.getUTCHours() * 60 + now.getUTCMinutes();
  return day >= 1 && day <= 5 && ((m >= 555 && m <= 690) || (m >= 780 && m <= 905));
}

/* ---------------- intel ---------------- */
async function loadIntel() {
  const kind = $('#intelKind').value;
  const days = $('#intelDays').value;
  const minImp = $('#intelMin').value;
  const q = $('#intelQuery').value.trim();
  const params = new URLSearchParams({ days, minImportance: minImp, limit: '80' });
  if (kind) params.set('kind', kind);
  if (/^\d{6}$/.test(q)) params.set('symbol', q);
  else if (q) params.set('q', q);
  $('#intelList').innerHTML = '<div class="skeleton tall"></div>';
  try {
    const data = await api(`/api/intel?${params}`);
    const s = data.stats;
    $('#intelStats').innerHTML = `
      <span class="stat-chip">总入库 <b>${s.total}</b></span>
      <span class="stat-chip">今日新增 <b>${s.today}</b></span>
      <span class="stat-chip">24h 高重要度 <b>${s.high24h}</b></span>
      <span class="stat-chip">当前筛选 <b>${data.rows.length}</b></span>`;
    renderIntelList(data.rows);
  } catch (err) {
    $('#intelList').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

function renderIntelList(rows) {
  if (!rows.length) {
    $('#intelList').innerHTML = '<div class="empty">没有匹配的情报。可尝试放宽时间或重要度，或点击「刷新数据」。</div>';
    return;
  }
  $('#intelList').innerHTML = rows.map((r) => {
    const s = r.sentiment >= 0.25 ? 'pos' : r.sentiment <= -0.25 ? 'neg' : 'neu';
    const syms = (r.symbols || []).slice(0, 3).map((x) => `<span class="tag">${esc(x.name || x.code)}</span>`).join('');
    const tags = (r.tags || []).slice(0, 3).map((x) => `<span class="tag">${esc(x)}</span>`).join('');
    const url = safeUrl(r.url);
    return `<article class="intel-card ${s}">
      <div class="intel-title">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a>` : esc(r.title)}</div>
      ${r.body ? `<div class="intel-body">${esc(r.body)}</div>` : ''}
      <div class="intel-meta">
        <span>${esc(KIND_LABEL[r.kind] || r.kind)}</span><span>·</span><span>${esc(r.source || '')}</span><span>·</span><span>${fmtTime(r.publishedAt)}</span>
        <span class="${sentiClass(r.sentiment)}">${sentiLabel(r.sentiment)}</span>
        ${syms}${tags}
        <span class="imp-meter"><span>重要度</span><span class="track"><span class="fill" style="width:${Math.round((r.importance || 0) * 100)}%"></span></span><span>${(r.importance || 0).toFixed(2)}</span></span>
      </div>
    </article>`;
  }).join('');
}

/* ---------------- watch ---------------- */
async function loadWatch() {
  const box = $('#watchList');
  box.innerHTML = '<div class="skeleton tall"></div>';
  try {
    const rows = await api('/api/watchlist?signals=1');
    if (!rows.length) {
      box.innerHTML = '<div class="empty">还没有自选。输入代码后点击「加入自选」。</div>';
      return;
    }
    box.innerHTML = rows.map((r) => `
      <div class="watch-row" data-code="${esc(r.code)}">
        <div class="watch-symbol"><strong>${esc(r.name)}</strong><span>${esc(codeOf(r))} · ${esc(r.industry || '—')}${r.currency && r.currency !== 'CNY' ? ` · ${r.currency}` : ''}</span></div>
        <div class="watch-num"><strong>${priceLabel(r.price, r.currency)}</strong><div class="watch-sub ${clsOf(r.changePct)}">${fmtPct(r.changePct)}</div></div>
        <div><span class="tag-mini">技术 ${r.signal?.score ?? '—'}</span><div class="watch-sub">${esc(r.signal?.label || '—')}</div></div>
        <div><div class="score-bar"><i style="width:${Math.max(2, r.signal?.score ?? 0)}%"></i></div><div class="watch-sub">情报 ${r.intel?.count ?? 0} 条 · ${sentiLabel(r.intel?.sentiment ?? 0)}</div></div>
        <div class="watch-sub">支撑 ${r.signal?.levels?.support ?? '—'}<br/>压力 ${r.signal?.levels?.resistance ?? '—'}</div>
        <div><button class="mini-btn" data-remove="${esc(r.code)}">移除</button></div>
      </div>`).join('');
    $$('#watchList .watch-row').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.dataset.remove) return;
        openDetail(el.dataset.code);
      });
    });
    $$('#watchList [data-remove]').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await api(`/api/watchlist/${b.dataset.remove}`, { method: 'DELETE' });
        toast('已移除自选');
        loadWatch();
        loadWatchQuick();
      } catch (err) { toast(err.message, true); }
    }));
  } catch (err) {
    box.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
  loadAlerts();
}

async function loadAlerts() {
  const box = $('#alertList');
  try {
    const [rows, status] = await Promise.all([api('/api/alerts'), api('/api/alerts/status').catch(() => null)]);
    const tick = status?.tick;
    const statusLine = tick
      ? `离线检查最近 ${fmtTime(tick.at)}：${tick.checked} 条活跃，${(tick.triggered || []).length} 条触发；计划任务需自行安装。`
      : '提醒检查依赖服务调度（约 60 秒）；服务关闭时可运行 npm run alerts:tick，或安装计划任务。';
    if ($('#alertStatus')) $('#alertStatus').textContent = statusLine;
    if (!rows.length) {
      box.innerHTML = '<div class="empty">暂无提醒。</div>';
      return;
    }
    box.innerHTML = rows.map((a) => {
      const hit = a.triggeredAt && !a.active;
      const unit = a.type.startsWith('pct') ? '%' : ` ${unitOf(a.currency)}`;
      return `<div class="alert-row ${hit ? 'hit' : ''}">
        <strong>${esc(a.name || '')}</strong><span class="muted">${esc(a.displayCode || a.code)}</span>
        <span class="grow">${ALERT_LABEL[a.type] || a.type} ${a.threshold}${unit}</span>
        <small>${hit ? `已于 ${fmtTime(a.triggeredAt)} 触发（值 ${fmt(a.triggeredValue)}）` : a.lastValue != null ? `当前 ${fmt(a.lastValue)}` : '等待检查'}</small>
        ${hit ? `<button class="mini-btn" data-rearm="${a.id}">重新启用</button>` : ''}
        <button class="mini-btn" data-del="${a.id}">删除</button>
      </div>`;
    }).join('');
    $$('#alertList [data-del]').forEach((b) => b.addEventListener('click', async () => {
      await api(`/api/alerts/${b.dataset.del}`, { method: 'DELETE' }).catch((e) => toast(e.message, true));
      loadAlerts();
    }));
    $$('#alertList [data-rearm]').forEach((b) => b.addEventListener('click', async () => {
      await api(`/api/alerts/${b.dataset.rearm}/rearm`, { method: 'POST' }).catch((e) => toast(e.message, true));
      loadAlerts();
    }));
  } catch (err) {
    box.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

/* ---------------- portfolio ---------------- */
async function loadPortfolio() {
  try {
    const portfolios = await api('/api/portfolios');
    state.portfolios = portfolios;
    if (!portfolios.some((p) => p.id === state.portfolioId)) state.portfolioId = portfolios[0]?.id || 1;
    renderPortfolioSelector();
    const pid = state.portfolioId;
    const [p, trades, risk, perf] = await Promise.all([
      api(`/api/portfolio?portfolio=${pid}`),
      api(`/api/trades?limit=100&portfolio=${pid}`),
      api(`/api/portfolio/risk?portfolio=${pid}`).catch((e) => ({ available: false, reason: e.message, warnings: [], correlations: [], industries: [] })),
      api(`/api/portfolio/performance?portfolio=${pid}&days=180&benchmark=${state.benchmarkMode}`).catch((e) => ({ available: false, reason: e.message, warnings: [] })),
    ]);
    renderPortfolio(p, trades, risk, perf);
    loadCashFlows();
  } catch (err) {
    $('#positionTable').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
    $('#portfolioPerformance').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

async function loadCashFlows() {
  const box = $('#cashFlowList');
  if (!box) return;
  try {
    const rows = await api(`/api/cashflows?portfolio=${state.portfolioId}&limit=100`);
    if (!rows.length) {
      box.innerHTML = '<div class="empty">暂无资金流水。未记录入金时，现金可能为负，MWR 不可用。</div>';
      return;
    }
    box.innerHTML = rows
      .map(
        (f) => `<div class="alert-row">
          <span class="muted">${esc(f.date)}</span><strong class="${f.amount >= 0 ? 'up' : 'down'}">${f.amount >= 0 ? '入金' : '出金'} ${fmt(Math.abs(f.amount))} ${esc(f.currency)}</strong>
          <span class="grow">${esc(f.note || '')}</span>
          <button class="mini-btn" data-cash-del="${f.id}">删除</button>
        </div>`,
      )
      .join('');
    $$('#cashFlowList [data-cash-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm('确认删除这条资金流水？')) return;
        await api(`/api/cashflows/${b.dataset.cashDel}`, { method: 'DELETE' }).catch((e) => toast(e.message, true));
        toast('已删除资金流水');
        loadPortfolio();
      }),
    );
  } catch (err) {
    box.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

function renderPortfolioSelector() {
  const sel = $('#portfolioSelect');
  if (!sel) return;
  sel.innerHTML = state.portfolios
    .map((p) => `<option value="${p.id}" ${p.id === state.portfolioId ? 'selected' : ''}>${esc(p.name)}（${p.tradeCount ?? 0} 笔）</option>`)
    .join('');
  const current = state.portfolios.find((p) => p.id === state.portfolioId);
  $('#portfolioMeta').textContent = current ? `当前组合 #${current.id} · ${current.baseCurrency}` : '';
  const cashDate = $('#cashDate');
  if (cashDate && !cashDate.value) cashDate.value = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

function renderPerformance(p, perf) {
  const box = $('#portfolioPerformance');
  if (!box) return;
  const twr = perf.twr || {};
  const mwr = perf.mwr || {};
  const bm = perf.benchmark || {};
  const cards = [
    ['TWR 时间加权', twr.available ? fmtPct(twr.value) : '—', twr.available ? `年化 ${fmtPct(twr.annualized)}` : '不可用'],
    ['MWR 资金加权', mwr.available ? fmtPct(mwr.value) : '—', mwr.available ? 'XIRR' : mwr.reason || '需入金/出金'],
    ['合成基准', bm.available ? fmtPct(bm.return) : '—', bm.available ? bm.label : bm.reason || '不可用'],
    ['超额收益', bm.available && twr.available ? fmtPct(bm.excess) : '—', bm.available ? '相对基准' : '—'],
    ['组合权益', fmt(perf.equity), '市值 + 现金'],
    ['期末估值', fmt(perf.finalValue), perf.period ? `${perf.period.from} ~ ${perf.period.to}` : '—'],
  ];
  const cashItems = (p.cash?.items || []).filter((c) => Math.abs(c.balance) > 1e-9);
  const cashHtml = cashItems.length
    ? cashItems.map((c) => `<span class="stat-chip">${esc(c.currency)} <b class="${clsOf(c.balance)}">${fmt(c.balance)}</b>${c.balanceCny != null ? ` · ¥${fmt(c.balanceCny)}` : ''}</span>`).join('')
    : '<span class="muted tiny">暂无现金余额；在「现金流水」接口录入入金/出金后可计算 MWR。</span>';
  const warn = (perf.warnings || []).map((w) => `<div class="risk-item">${esc(w)}</div>`).join('');
  const reason = !perf.available && perf.reason ? `<div class="muted-box">${esc(perf.reason)}</div>` : '';
  box.innerHTML = `
    <div class="panel-head" style="margin-bottom:8px"><h3>组合收益与现金</h3><span class="muted tiny"><label style="cursor:pointer"><input type="checkbox" id="perfBenchHist" ${state.benchmarkMode === 'historical' ? 'checked' : ''}/> 历史权重基准</label></span></div>
    <div class="risk-metrics perf-metrics">${cards.map(([label, value, sub]) => `<div class="risk-metric"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(sub || '')}</small></div>`).join('')}</div>
    ${reason}
    <div class="cash-row"><span class="muted tiny">现金账户</span>${cashHtml}<span class="muted tiny">净入金 ¥${fmt(p.cash?.netDepositsCny)}</span></div>
    ${perf.series?.length ? `<div class="risk-chart-box"><canvas id="perfChart" height="90"></canvas><span class="muted tiny">组合权益曲线（${perf.series.length} 个采样点）</span></div>` : ''}
    ${warn}
    ${perf.formula ? `<div class="muted tiny" style="margin-top:6px">${esc(perf.formula.twr)}；${esc(perf.formula.mwr)}；${esc(perf.formula.benchmark || '')}</div>` : ''}`;
  $('#perfBenchHist')?.addEventListener('change', (e) => {
    state.benchmarkMode = e.target.checked ? 'historical' : 'current';
    localStorage.setItem('fi.benchmarkMode', state.benchmarkMode);
    loadPortfolio();
  });
  if (perf.series?.length) drawLine($('#perfChart'), perf.series.map((x) => x.value), '#5fd4ff', 90);
}

function renderRiskBox(p, risk) {
  const parts = [];
  if (risk.available) {
    const m = risk.metrics;
    parts.push(`<div class="risk-metrics">
      <div class="risk-metric"><span>年化波动</span><strong>${fmt(m.volatility, 1)}%</strong></div>
      <div class="risk-metric"><span>最大回撤</span><strong class="down">${fmt(m.maxDrawdown, 1)}%</strong></div>
      <div class="risk-metric"><span>夏普</span><strong>${m.sharpe ?? '—'}</strong></div>
      <div class="risk-metric"><span>基准 Beta</span><strong>${m.beta ?? '—'}</strong></div>
      <div class="risk-metric"><span>分散度</span><strong>${m.diversificationScore}/100</strong></div>
      <div class="risk-metric"><span>有效持仓</span><strong>${m.effectivePositions}</strong></div>
    </div>`);
    if (risk.benchmark?.available) {
      parts.push(`<div class="risk-sub"><h4>合成基准</h4><div class="risk-line"><span>${esc(risk.benchmark.label)}</span><b>${fmtPct(risk.benchmark.return)}</b></div></div>`);
    }
    parts.push('<div class="risk-chart-box"><canvas id="riskChart" height="90"></canvas><span class="muted tiny">组合净值曲线（近 ' + risk.period.days + ' 个交易日，起点 100）</span></div>');
    if (risk.correlations?.length) {
      const nameOf = (code) => p.positions.find((x) => x.code === code)?.name || code;
      parts.push(`<div class="risk-sub"><h4>相关性最高的持仓对</h4>${risk.correlations.slice(0, 3).map((c) => `<div class="risk-line"><span>${esc(nameOf(c.a))} ↔ ${esc(nameOf(c.b))}</span><b>${c.value}</b></div>`).join('')}</div>`);
    }
  } else {
    parts.push(`<div class="risk-item">${esc(risk.reason || '暂无持仓，无法计算组合风险')}</div>`);
  }
  const riskWarnings = (risk.warnings || []).filter((w) => {
    if (!p.warnings?.length) return true;
    return !(w.startsWith('单一标的') || w.startsWith('行业 '));
  });
  for (const w of [...(p.warnings || []), ...riskWarnings]) parts.push(`<div class="risk-item">${esc(w)}</div>`);
  if (!p.warnings?.length && !riskWarnings.length && risk.available) parts.push('<div class="risk-ok">集中度、行业暴露与相关性未触发规则警报。</div>');
  if (p.industries?.length) {
    parts.push('<div style="margin-top:6px">' + p.industries.slice(0, 6).map((i) => `
      <div class="alloc-row"><span>${esc(i.name)}</span><span class="alloc-track"><i style="width:${Math.min(100, i.weight)}%"></i></span><span>${fmt(i.weight, 1)}%</span></div>`).join('') + '</div>');
  }
  if (p.totals.mixedCurrency) parts.push('<div class="muted tiny">非人民币持仓已按当前汇率折算为人民币，合计口径为 CNY。</div>');
  $('#portfolioRisk').innerHTML = parts.join('');
  if (risk.available && risk.metrics.equity?.length) {
    drawLine($('#riskChart'), risk.metrics.equity, '#5fd4ff', 90);
  }
}

function renderPortfolio(p, trades, risk = { available: false, warnings: [], correlations: [], industries: [] }, perf = { available: false, warnings: [] }) {
  const t = p.totals;
  $('#portfolioTotals').innerHTML = `
    <div class="total-card"><span>持仓市值（CNY）</span><strong>${fmt(t.marketValue)}</strong></div>
    <div class="total-card"><span>现金（CNY）</span><strong class="${clsOf(t.cash)}">${fmt(t.cash)}</strong></div>
    <div class="total-card"><span>组合权益（CNY）</span><strong>${fmt(t.equity)}</strong></div>
    <div class="total-card"><span>浮动盈亏（CNY）</span><strong class="${clsOf(t.unrealized)}">${fmt(t.unrealized)}</strong></div>
    <div class="total-card"><span>已实现盈亏（CNY）</span><strong class="${clsOf(t.realized)}">${fmt(t.realized)}</strong></div>
    <div class="total-card"><span>今日盈亏（CNY）</span><strong class="${clsOf(t.dayPnl)}">${fmt(t.dayPnl)}</strong></div>
    <div class="total-card"><span>持仓标的</span><strong>${t.positionCount}</strong></div>`;

  renderPerformance(p, perf);
  renderRiskBox(p, risk);

  if (!p.positions.length) {
    $('#positionTable').innerHTML = '<div class="empty">暂无持仓。用右侧表单或自然语言「记录买入 600519 100股 1400元」开始。</div>';
  } else {
    $('#positionTable').innerHTML = `<table><thead><tr><th>标的</th><th>持仓</th><th>成本</th><th>现价</th><th>市值</th><th>浮动盈亏</th><th>今日</th><th>权重</th></tr></thead><tbody>
      ${p.positions.map((x) => {
        const w = p.allocation.find((a) => a.code === x.code)?.weight ?? 0;
        const unit = unitOf(x.currency);
        const native = x.currency && x.currency !== 'CNY';
        return `<tr data-code="${esc(x.code)}">
          <td><strong>${esc(x.name)}</strong> <span class="muted">${esc(codeOf(x))}${native ? ` · ${x.currency}` : ''}</span></td>
          <td>${x.qty}</td><td>${fmt(x.avgCost)}</td><td>${priceLabel(x.price, x.currency)}</td>
          <td>${native ? `${fmt(x.marketValue)} ${unit}` : fmtMoney(x.marketValue)}</td>
          <td class="${clsOf(x.pnl)}">${fmt(x.pnl)} ${native ? unit : ''}（${fmtPct(x.pnlPct)}）</td>
          <td class="${clsOf(x.todayPnl)}">${fmt(x.todayPnl)} ${native ? unit : ''}</td><td>${fmt(w, 1)}%</td>
        </tr>`;
      }).join('')}</tbody></table>`;
    $$('#positionTable tr[data-code]').forEach((tr) => tr.addEventListener('click', () => openDetail(tr.dataset.code)));
  }

  if (!trades.length) {
    $('#tradeTable').innerHTML = '<div class="empty">暂无交易记录。</div>';
  } else {
    $('#tradeTable').innerHTML = `<table><thead><tr><th>日期</th><th>标的</th><th>方向</th><th>价格</th><th>数量</th><th>手续费</th><th>备注</th><th></th></tr></thead><tbody>
      ${trades.map((x) => `<tr>
        <td>${esc(x.tradeDate)}</td><td>${esc(x.name || '')} <span class="muted">${esc(codeOf(x))}${x.currency && x.currency !== 'CNY' ? ` · ${x.currency}` : ''}</span></td>
        <td class="${x.side === 'buy' ? 'up' : 'down'}">${x.side === 'buy' ? '买入' : '卖出'}</td>
        <td>${priceLabel(x.price, x.currency)}</td><td>${x.qty}</td><td>${fmt(x.fee)}</td><td>${esc(x.note || '')}</td>
        <td><button class="mini-btn" data-trade-del="${x.id}">删除</button></td>
      </tr>`).join('')}</tbody></table>`;
    $$('#tradeTable [data-trade-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('确认删除这条交易记录？')) return;
      await api(`/api/trades/${b.dataset.tradeDel}`, { method: 'DELETE' }).catch((e) => toast(e.message, true));
      toast('已删除');
      loadPortfolio();
    }));
  }
}

/* ---------------- rebalance / portfolios ---------------- */
async function createPortfolioFromUi() {
  const name = $('#portfolioName').value.trim();
  if (!name) return toast('请输入组合名称', true);
  try {
    const p = await api('/api/portfolios', { method: 'POST', body: JSON.stringify({ name }) });
    $('#portfolioName').value = '';
    state.portfolioId = p.id;
    localStorage.setItem('fi.portfolioId', String(p.id));
    toast(`已创建组合「${p.name}」`);
    await loadPortfolio();
  } catch (err) {
    toast(err.message, true);
  }
}

async function generateRebalance() {
  const raw = $('#rebalanceTargets').value.trim();
  const reserve = Number($('#rebalanceReserve').value) || 0;
  const mode = $('#rebalanceMode')?.value || 'explicit';
  const targets = [];
  let cashWeight = 0;
  for (const part of raw.split(/[,，;；\s]+/)) {
    const m = part.match(/^([^:：]+)[:：](\d+(?:\.\d+)?)$/);
    if (!m) continue;
    if (/^(现金|cash)$/i.test(m[1])) cashWeight += Number(m[2]);
    else targets.push({ code: m[1], weight: Number(m[2]) });
  }
  if (mode === 'explicit' && !targets.length) return toast('请输入目标权重，如 600519:40,510300:30', true);
  const feeBps = Number($('#rebalanceFeeBps')?.value) || 0;
  const sellTaxBps = Number($('#rebalanceSellTaxBps')?.value) || 0;
  const minFeeCny = Number($('#rebalanceMinFee')?.value) || 0;
  const fees = feeBps || sellTaxBps || minFeeCny ? { buyBps: feeBps, sellBps: feeBps, sellTaxBps, minFeeCny } : null;
  $('#rebalanceBox').textContent = '计算中…（风险平价可能需要拉取行情）';
  try {
    const r = await api('/api/portfolio/rebalance', {
      method: 'POST',
      body: JSON.stringify({
        portfolioId: state.portfolioId,
        mode,
        targets,
        cashReservePct: Math.min(95, reserve + cashWeight),
        maxWeightPct: Number($('#rebalanceMaxWeight')?.value) || 0,
        maxIndustryWeightPct: Number($('#rebalanceMaxIndustry')?.value) || 0,
        fees,
      }),
    });
    renderRebalance(r);
  } catch (err) {
    $('#rebalanceBox').textContent = err.message;
    toast(err.message, true);
  }
}

function renderRebalance(r) {
  const box = $('#rebalanceBox');
  if (!r.available) {
    box.innerHTML = `<div class="muted-box">${esc(r.reason || '无法生成再平衡清单')}</div>`;
    return;
  }
  const rows = (r.actions || []).map((a) => {
    if (a.available === false) {
      return `<div class="alert-row"><strong>${esc(a.name)}</strong><span class="grow">${esc(a.reason)}</span></div>`;
    }
    const label = a.action === 'buy' ? '买入' : a.action === 'sell' ? '卖出' : '保持';
    const feeText = a.estimatedFeeCny > 0 ? ` · 费用 ¥${fmt(a.estimatedFeeCny)}` : '';
    return `<div class="alert-row">
      <strong>${esc(a.name)}</strong><span class="muted">${esc(a.code)}</span>
      <span class="grow ${a.action === 'buy' ? 'up' : a.action === 'sell' ? 'down' : ''}">${label} ${a.qty} 股 @ ${a.price} ${esc(a.currency)} ≈ ¥${fmt(a.estimatedAmountCny)}${feeText}</span>
      <small>${esc(a.note || '')}</small>
    </div>`;
  }).join('');
  const strategy = r.strategy?.label ? ` · ${r.strategy.label}` : '';
  const feeLine = r.feesEstimated ? ` · 估算费用 ¥${fmt(r.estimatedFeesCny)}` : '';
  const constraintBits = [];
  if (r.constraints?.maxWeightPct) constraintBits.push(`单票≤${r.constraints.maxWeightPct}%`);
  if (r.constraints?.maxIndustryWeightPct) constraintBits.push(`行业≤${r.constraints.maxIndustryWeightPct}%`);
  box.innerHTML = `
    <div class="muted" style="margin-bottom:6px">权益 ¥${fmt(r.equityCny)} · 现金 ¥${fmt(r.cashCny)} · 预留 ${r.cashReservePct}%${feeLine}${constraintBits.length ? ` · ${constraintBits.join(' / ')}` : ''}${strategy} · 执行后现金 ¥${fmt(r.cashAfterCny)}</div>
    ${r.strategy?.weights?.length ? `<div class="muted tiny" style="margin-bottom:6px">目标权重：${r.strategy.weights.slice(0, 12).map((x) => `${esc(x.code)} ${fmt(x.weight, 1)}%`).join(' / ')}</div>` : ''}
    ${rows || '<div class="muted tiny">目标与当前持仓一致，无需调整。</div>'}
    ${(r.warnings || []).map((w) => `<div class="risk-item">${esc(w)}</div>`).join('')}`;
}

/* ---------------- chat ---------------- */
function chatStorageKey() { return 'fi.chat.v1'; }

function restoreChat() {
  try {
    state.chat = JSON.parse(localStorage.getItem(chatStorageKey()) || '[]');
  } catch { state.chat = []; }
  if (!state.chat.length) {
    addBot('你好，我是你的理财情报助手。我会持续采集新闻、公告、快讯和研报，并把行情、技术与持仓放在一起分析。\n你可以直接问：今天市场怎么样？/ 分析一下宁德时代 / 我的持仓怎么样 / 提醒我茅台跌破1400元。', {
      suggestions: ['今天市场怎么样', '今天有什么重要消息', '分析一下宁德时代', '我的持仓怎么样'],
      silent: true,
    });
  } else {
    state.chat.forEach((m) => renderMessage(m, false));
    scrollChat();
  }
}

function saveChat() {
  state.chat = state.chat.slice(-40);
  localStorage.setItem(chatStorageKey(), JSON.stringify(state.chat));
}

function addUser(text) {
  const m = { role: 'user', text, at: Date.now() };
  state.chat.push(m);
  renderMessage(m);
  saveChat();
}

function addBot(text, extra = {}) {
  const m = { role: 'bot', text, ...extra, at: Date.now() };
  if (!extra.silent) state.chat.push(m);
  renderMessage(m);
  if (!extra.silent) saveChat();
  return m;
}

function renderMessage(m, animate = true) {
  const log = $('#chatLog');
  const wrap = document.createElement('div');
  wrap.className = `msg ${m.role}`;
  const cards = (m.cards || []).map((c) => `
    <div class="msg-card">
      <div>${safeUrl(c.url) ? `<a href="${esc(safeUrl(c.url))}" target="_blank" rel="noopener noreferrer">${esc(c.title)}</a>` : esc(c.title)}</div>
      <div class="muted tiny">${esc(c.source || '')} · ${fmtTime(c.publishedAt)} · 重要度 ${(c.importance ?? 0).toFixed(2)}</div>
    </div>`).join('');
  wrap.innerHTML = `
    <div class="bubble">${esc(m.text)}</div>
    ${cards ? `<div class="msg-cards">${cards}</div>` : ''}
    ${m.commentary ? `<div class="commentary">模型解读：${esc(m.commentary)}</div>` : ''}
    <div class="msg-meta">${m.intent ? esc(m.intent) : m.role === 'user' ? '你' : '助手'} · ${new Date(m.at || Date.now()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</div>`;
  log.appendChild(wrap);
  log.scrollTop = log.scrollHeight;
  if (m.suggestions?.length) renderSuggestions(m.suggestions);
}

function renderSuggestions(list) {
  const box = $('#chatSuggestions');
  box.innerHTML = list.map((s) => `<button class="sugg" type="button">${esc(s)}</button>`).join('');
  $$('#chatSuggestions .sugg').forEach((b) => b.addEventListener('click', () => sendChat(b.textContent)));
}

function scrollChat() {
  const log = $('#chatLog');
  log.scrollTop = log.scrollHeight;
}

async function sendChat(q) {
  if (!q.trim()) return;
  addUser(q);
  $('#chatInput').value = '';
  $('#chatInput').style.height = 'auto';
  renderSuggestions([]);
  const log = $('#chatLog');
  const typing = document.createElement('div');
  typing.className = 'msg bot';
  typing.id = 'typing';
  typing.innerHTML = '<div class="bubble"><span class="typing"><i></i><i></i><i></i></span></div>';
  log.appendChild(typing);
  scrollChat();
  try {
    const useLLM = state.llmEnabled && $('#llmToggle')?.checked !== false;
    const data = await api('/api/ask', { method: 'POST', body: JSON.stringify({ q, useLLM }) });
    typing.remove();
    addBot(data.answer, {
      cards: data.cards,
      commentary: data.commentary,
      suggestions: data.suggestions,
      intent: data.intentLabel,
    });
  } catch (err) {
    typing.remove();
    addBot(`查询失败：${err.message}`, { suggestions: ['刷新情报', '今天市场怎么样'] });
  }
}

/* ---------------- detail modal ---------------- */
function closeModal() { $('#modal').classList.add('hidden'); }

async function openDetail(code) {
  const modal = $('#modal');
  modal.classList.remove('hidden');
  $('#modalBody').innerHTML = '<div class="skeleton tall"></div>';
  try {
    const d = await api(`/api/stock/${code}`);
    renderDetail(d);
  } catch (err) {
    $('#modalBody').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

function renderEvidence(ev) {
  if (!ev || !ev.count) {
    return `<div class="detail-panel evidence-panel" style="margin-top:14px">
      <div class="panel-head" style="margin-bottom:6px"><h4>情报证据链</h4></div>
      <div class="muted tiny">近30日暂无匹配证据。港美股新闻已覆盖常见公司（腾讯、阿里、苹果、英伟达、特斯拉等），未收录的公司不会打标。</div>
    </div>`;
  }
  const citations = (ev.citations || []).slice(0, 6).map((c) => {
    const url = safeUrl(c.url);
    return `<div class="evidence-cite">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(c.title)}</a>` : esc(c.title)}<span>${esc(c.source || '')} · ${fmtTime(c.publishedAt)}</span></div>`;
  }).join('');
  const events = (ev.keyEvents || []).slice(0, 5).map((e) => {
    const url = safeUrl(e.url);
    return `<div class="evidence-event">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(e.title)}</a>` : esc(e.title)}<span>${esc(e.source || '')} · 重要度 ${(e.importance ?? 0).toFixed(2)}</span></div>`;
  }).join('');
  const timeline = (ev.timeline || []).slice(0, 6).map((t) => `
    <div class="evidence-day">
      <div class="evidence-date"><b>${esc(t.date)}</b><span>${t.items} 条 · ${sentiLabel(t.sentiment)}</span></div>
      <div class="muted tiny">${t.titles.map((x) => esc(x.title)).join('；')}</div>
    </div>`).join('');
  const graph = ev.graph || {};
  const chains = (graph.eventChains || []).slice(0, 4).map((c) => `
    <div class="evidence-chain">
      <div class="evidence-chain-head"><b>${esc(c.event)}</b><span>${c.count} 条 · ${sentiLabel(c.sentiment)}</span></div>
      <div class="muted tiny">${(c.items || []).map((i) => esc(i.title)).join('；')}</div>
      ${c.sectors?.length ? `<div class="graph-node-row">${c.sectors.map((s) => `<span class="graph-chip">${esc(s)}</span>`).join('')}</div>` : ''}
    </div>`).join('');
  const graphNodes = (graph.nodes || []).filter((n) => n.type === 'sector' || n.type === 'symbol').slice(0, 12);
  return `<div class="detail-panel evidence-panel" style="margin-top:14px">
    <div class="panel-head" style="margin-bottom:8px"><h4>情报证据链 · 近${ev.days}日</h4><span class="muted tiny">${esc(ev.coverage?.from || '')} ~ ${esc(ev.coverage?.to || '')}</span></div>
    <div class="evidence-metrics">
      <span>证据 <b>${ev.count}</b> 条</span>
      <span class="${sentiClass(ev.sentiment)}">情绪 ${esc(ev.sentimentLabel || sentiLabel(ev.sentiment))}</span>
      <span class="up">偏多 ${ev.positive}</span>
      <span class="down">偏空 ${ev.negative}</span>
      <span>中性 ${ev.neutral}</span>
    </div>
    ${chains ? `<div class="evidence-graph"><div class="panel-head" style="margin-bottom:6px"><h4>事件图谱</h4><span class="muted tiny">情报 → 板块 / 事件</span></div>${chains}<div class="graph-node-row">${graphNodes.map((n) => `<span class="graph-chip">${esc(n.label)}${n.count ? ` ${n.count}` : ''}</span>`).join('')}</div></div>` : ''}
    <div class="evidence-grid">
      <div><h4>关键事件</h4>${events || '<div class="muted tiny">暂无</div>'}</div>
      <div><h4>按日时间线</h4>${timeline || '<div class="muted tiny">暂无</div>'}</div>
    </div>
    <div class="evidence-citations"><h4>来源引用</h4>${citations || '<div class="muted tiny">暂无</div>'}</div>
  </div>`;
}

function renderFilings(filings, symbol) {
  const items = (filings || []).filter((f) => f.status === 'parsed');
  const unsupported = (filings || []).filter((f) => f.status === 'unsupported');
  const metricText = (f) => {
    const parsed = f.parsed || {};
    const metrics = (parsed.metrics || []).slice(0, 4).map((m) => {
      const v = m.values?.[0];
      if (!v) return '';
      const num = m.perShare ? v.reported : v.value;
      return `${m.label} ${fmt(num, m.perShare ? 2 : 0)}${m.currency ? ` ${m.currency}` : ''}`;
    }).filter(Boolean);
    if (metrics.length) return metrics.join('｜');
    if (parsed.source === 'hkex-pdf-ocr' && parsed.excerpt) return `PDF OCR：${parsed.excerpt.slice(0, 140)}…（识别近似，金额以原文为准）`;
    if (parsed.mda?.text) return `MD&A：${parsed.mda.text.slice(0, 120)}…`;
    if (parsed.riskFactors?.text) return `风险因素：${parsed.riskFactors.text.slice(0, 120)}…`;
    if (parsed.guidance?.length) return `指引：${parsed.guidance[0].text.slice(0, 120)}…`;
    return parsed.category || parsed.reason || '已解析';
  };
  const rows = items.slice(0, 6).map((f) => {
    const url = safeUrl(f.url);
    const parsed = f.parsed || {};
    const extras = [];
    if (parsed.mda?.text) extras.push(`<div><b>MD&amp;A</b>：${esc(parsed.mda.text.slice(0, 500))}${parsed.mda.truncated ? '…' : ''}</div>`);
    if (parsed.segments?.length) {
      const seg = parsed.segments[0];
      extras.push(`<div><b>分部表（${parsed.segments.length} 张）</b>：${seg.rows.slice(0, 4).map((r) => esc(r.filter(Boolean).join(' '))).join('；')}</div>`);
    }
    if (parsed.guidanceTables?.length) extras.push(`<div><b>指引表</b>：${parsed.guidanceTables.length} 张，金额与口径需核对原文</div>`);
    if (parsed.source === 'hkex-pdf-ocr' && parsed.warnings?.length) extras.push(`<div>${esc(parsed.warnings.join('；'))}</div>`);
    const detail = extras.length ? `<details class="filing-extra"><summary>章节与提示</summary>${extras.join('')}</details>` : '';
    return `<div class="filing-row">
      <div class="filing-head">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(f.title)}</a>` : esc(f.title)}<span class="tag-mini">${esc(parsed.category || f.form || '公告')}</span></div>
      <div class="muted tiny">${esc(f.summary || metricText(f))}</div>
      ${detail}
    </div>`;
  }).join('');
  const unsupportedNote = unsupported.length
    ? `<div class="muted tiny">${unsupported.length} 条公告未做全文抽取（网络、格式、OCR 或体积限制），已保留原文链接与标题分类。</div>`
    : '';
  return `<div class="detail-panel filings-panel" style="margin-top:14px">
    <div class="panel-head" style="margin-bottom:8px"><h4>公告全文解析</h4><span class="muted tiny">SEC 财报科目/MD&amp;A/分部/指引；港交所 HTML 与 PDF OCR（文本近似，金额以原文为准）</span></div>
    ${rows || '<div class="muted tiny">暂无已解析公告。可按需解析最近公告（需要访问交易所原文，PDF OCR 可能耗时数十秒）。</div>'}
    ${unsupportedNote}
    <div class="modal-actions" style="margin-top:8px"><button class="btn ghost" id="parseFilings">解析最近公告</button></div>
    <div id="parseFilingsBox" class="muted tiny"></div>
  </div>`;
}

function renderDetail(d) {
  const q = d.quote;
  const a = d.advice;
  const tech = d.technical || {};
  const levels = tech.levels || {};
  const intelRows = (d.intel?.rows || []).slice(0, 5);
  const summary = d.intel?.summary;
  const parts = tech.parts || {};
  const unit = unitOf(q.currency);
  const advUnit = unitOf(a?.currency || q.currency);
  const ev = d.evidence || { count: 0 };
  const techSignals = (tech.score ?? 50) >= 50 ? [...(tech.signals || []), ...(tech.negativeSignals || [])] : [...(tech.negativeSignals || []), ...(tech.signals || [])];
  const partBar = (label, value, max) => `<div class="kv"><span>${label}</span><span>${value ?? '—'} / ${max}</span></div>`;
  const evidenceHtml = renderEvidence(ev);
  $('#modalBody').innerHTML = `
    <div class="detail-head">
      <div class="detail-title"><h2>${esc(q.name)}</h2><p>${esc(q.displayCode || q.code)}${q.currency !== 'CNY' ? ` · ${q.currency}` : ''} · ${esc(q.industry || '—')} · 技术 ${tech.score ?? '—'}（${esc(tech.label || '—')}）</p></div>
      <div class="detail-price"><strong>${priceLabel(q.price, q.currency)}</strong><span class="${clsOf(q.changePct)}">${fmtPct(q.changePct)}　${d.position ? `今日 ${fmt(d.position.todayPnl)} ${unit}` : '未持仓'}</span></div>
    </div>
    <div class="chart-box"><canvas id="klineCanvas"></canvas></div>
    <div class="detail-grid">
      <div class="detail-panel">
        <h4>技术面</h4>
        <div class="score-line"><span class="big-score">${tech.score ?? '—'}</span><span class="muted">${esc(tech.label || '')}</span></div>
        ${partBar('趋势', parts.trend, 40)}${partBar('动量', parts.momentum, 30)}${partBar('量能', parts.volume, 15)}${partBar('位置', parts.position, 15)}
        <ul class="bullets" style="margin-top:8px">${techSignals.map((s) => `<li>${esc(s)}</li>`).join('') || '<li class="muted">暂无信号</li>'}</ul>
        <div class="kv"><span>支撑</span><span>${levels.support ?? '—'}${levels.support ? ` ${unit}` : ''}</span></div>
        <div class="kv"><span>压力</span><span>${levels.resistance ?? '—'}${levels.resistance ? ` ${unit}` : ''}</span></div>
        <div class="kv"><span>止损参考</span><span>${levels.stopRef ?? '—'}${levels.stopRef ? ` ${unit}` : ''}</span></div>
        <div class="kv"><span>20日波动率</span><span>${fmt(tech.risk?.volatility20, 1)}%</span></div>
        <div class="kv"><span>60日最大回撤</span><span>${fmt(tech.risk?.maxDrawdown60, 1)}%</span></div>
      </div>
      <div class="detail-panel">
        <h4>情报面</h4>
        <div class="kv"><span>近7日情报</span><span>${summary?.count ?? 0} 条 · ${sentiLabel(summary?.sentiment ?? 0)}</span></div>
        <div class="kv"><span>偏多 / 偏空</span><span><span class="up">${summary?.positive ?? 0}</span> / <span class="down">${summary?.negative ?? 0}</span></span></div>
        <div style="margin-top:8px;display:flex;flex-direction:column;gap:7px">
          ${intelRows.map((r) => `<div class="msg-card">${safeUrl(r.url) ? `<a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a>` : esc(r.title)}<div class="muted tiny">${esc(r.source || '')} · ${fmtTime(r.publishedAt)}</div></div>`).join('') || '<div class="muted tiny">暂无相关情报</div>'}
        </div>
      </div>
    </div>
    ${evidenceHtml}
    ${renderFilings(d.filings || [], d.symbol)}
    <div class="detail-panel" style="margin-top:14px">
      <h4>综合研判</h4>
      ${a ? `
        <div class="verdict-box"><b>${esc(a.verdict.label)}</b>　${esc(a.verdict.action)}<br/><span class="muted">综合 ${a.composite} 分（技术 ${a.scores.technical} / 情报 ${a.scores.intel} / 市场 ${a.scores.market}），置信度 ${a.confidence}%</span></div>
        <div class="detail-grid" style="margin-top:10px">
          <div><h4 style="margin-bottom:5px">理由</h4><ul class="bullets">${(a.reasons || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
          <div><h4 style="margin-bottom:5px">风险</h4><ul class="bullets">${(a.risks || []).map((x) => `<li>${esc(x)}</li>`).join('') || '<li class="muted">未触发规则风险</li>'}<li>${esc(a.invalidation)}</li></ul></div>
        </div>
        <div class="muted-box" style="margin-top:10px">${esc(a.positionPlan?.text || '')}</div>
      ` : '<div class="muted-box">历史数据不足，暂无法生成综合研判。</div>'}
      <div class="modal-actions">
        <button class="btn" id="modalWatch">${d.watch ? '移出自选' : '加入自选'}</button>
        <button class="btn ghost" id="modalBacktest">运行回测</button>
        <button class="btn ghost" id="modalAsk">去问助手</button>
      </div>
      <div id="backtestBox"></div>
      <div class="muted tiny" style="margin-top:10px">${esc(a?.disclaimer || '公开数据研究参考，不构成投资建议。')}${a?.currency && a.currency !== 'CNY' ? ` 价格单位为 ${advUnit}。` : ''}</div>
    </div>`;

  drawKline($('#klineCanvas'), d.kline);
  $('#parseFilings')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    $('#parseFilingsBox').textContent = '正在解析最近公告，请稍候…';
    try {
      const r = await api('/api/filings/parse', { method: 'POST', body: JSON.stringify({ symbol: d.symbol, limit: 10 }) });
      toast(`解析完成：成功 ${r.parsed} 条，降级 ${r.unsupported} 条，失败 ${r.errors} 条`);
      if (r.parsed > 0) await openDetail(d.symbol);
      else $('#parseFilingsBox').textContent = r.items?.map((x) => x.summary || x.status).join('；') || '没有可解析的公告。';
    } catch (err) {
      toast(err.message, true);
      $('#parseFilingsBox').textContent = err.message;
    } finally {
      e.target.disabled = false;
    }
  });
  $('#modalWatch').addEventListener('click', async () => {
    try {
      const symbol = q.symbol || q.code;
      if (d.watch) await api(`/api/watchlist/${encodeURIComponent(symbol)}`, { method: 'DELETE' });
      else await api('/api/watchlist', { method: 'POST', body: JSON.stringify({ code: symbol, name: q.name }) });
      d.watch = !d.watch;
      $('#modalWatch').textContent = d.watch ? '移出自选' : '加入自选';
      toast(d.watch ? '已加入自选' : '已移出自选');
      loadWatchQuick();
      if (state.currentTab === 'watch') loadWatch();
    } catch (err) { toast(err.message, true); }
  });
  $('#modalBacktest').addEventListener('click', async (e) => {
    e.target.disabled = true;
    $('#backtestBox').innerHTML = '<div class="skeleton" style="margin-top:12px"></div>';
    try {
      const bt = await api(`/api/backtest?code=${encodeURIComponent(q.symbol || q.code)}&days=500`);
      renderBacktest(bt);
    } catch (err) {
      $('#backtestBox').innerHTML = `<div class="muted-box" style="margin-top:12px">${esc(err.message)}</div>`;
    } finally { e.target.disabled = false; }
  });
  $('#modalAsk').addEventListener('click', () => {
    closeModal();
    switchTab('assistant');
    sendChat(`分析一下${q.name}`);
  });
}

function renderBacktest(bt) {
  if (!bt.available) {
    $('#backtestBox').innerHTML = `<div class="muted-box" style="margin-top:12px">${esc(bt.message || '回测不可用')}</div>`;
    return;
  }
  $('#backtestBox').innerHTML = `
    <div class="muted-box" style="margin-top:12px">
      回测 ${esc(bt.period.from)} ~ ${esc(bt.period.to)}（${bt.period.days} 日），次日开盘成交。
      <div class="bt-stats">
        <div class="bt-stat">策略收益<b class="${clsOf(bt.totalReturn)}">${fmtPct(bt.totalReturn)}</b></div>
        <div class="bt-stat">买入持有<b class="${clsOf(bt.benchmarkReturn)}">${fmtPct(bt.benchmarkReturn)}</b></div>
        <div class="bt-stat">超额收益<b class="${clsOf(bt.excessReturn)}">${fmtPct(bt.excessReturn)}</b></div>
        <div class="bt-stat">最大回撤<b>${fmt(bt.maxDrawdown, 1)}%</b></div>
        <div class="bt-stat">交易次数<b>${bt.trades}</b></div>
        <div class="bt-stat">胜率<b>${bt.winRate ?? '—'}%</b></div>
        <div class="bt-stat">单次平均<b>${bt.avgTrade ?? '—'}%</b></div>
        <div class="bt-stat">年化<b>${bt.annualized ?? '—'}%</b></div>
      </div>
      <div style="margin-top:8px" class="muted tiny">${esc(bt.note)}</div>
    </div>`;
}

/* ---------------- charts ---------------- */
function drawSpark(canvas, values, color) {
  if (!canvas || !values?.length) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 140;
  const h = 34;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  drawLineOn(ctx, values, color, w, h);
}

function drawLine(canvas, values, color, height = 90) {
  if (!canvas || !values?.length) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 400;
  canvas.width = w * dpr;
  canvas.height = height * dpr;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  drawLineOn(ctx, values, color, w, height);
}

function drawLineOn(ctx, values, color, w, h) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = w / Math.max(1, values.length - 1);
  ctx.beginPath();
  values.forEach((v, i) => {
    const x = i * step;
    const y = h - 3 - ((v - min) / span) * (h - 8);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, `${color}44`);
  g.addColorStop(1, `${color}00`);
  ctx.fillStyle = g;
  ctx.fill();
}

function drawKline(canvas, klines) {
  if (!canvas || !klines?.length) return;
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth || 860;
  const H = 300;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const data = klines.slice(-120);
  const padL = 48;
  const padR = 10;
  const top = 12;
  const chartH = 200;
  const volTop = top + chartH + 26;
  const volH = 44;
  const lows = data.map((k) => k.low);
  const highs = data.map((k) => k.high);
  let min = Math.min(...lows);
  let max = Math.max(...highs);
  const span0 = max - min || 1;
  min -= span0 * 0.06;
  max += span0 * 0.06;
  const span = max - min;
  const step = (W - padL - padR) / data.length;
  const cw = Math.max(1.5, step * 0.58);
  const yOf = (v) => top + chartH - ((v - min) / span) * chartH;

  ctx.font = '10px "Segoe UI", sans-serif';
  ctx.strokeStyle = 'rgba(146,180,220,.10)';
  ctx.fillStyle = 'rgba(135,154,185,.8)';
  for (let i = 0; i <= 4; i++) {
    const v = min + (span * i) / 4;
    const y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    ctx.fillText(v.toFixed(2), 4, y + 3);
  }

  const ma = (n, idx) => {
    if (idx < n - 1) return null;
    let s = 0;
    for (let j = idx - n + 1; j <= idx; j++) s += data[j].close;
    return s / n;
  };

  data.forEach((k, i) => {
    const x = padL + i * step + step / 2;
    const isUp = k.close >= k.open;
    const color = isUp ? '#ff5d5d' : '#2fd08a';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, yOf(k.high));
    ctx.lineTo(x, yOf(k.low));
    ctx.stroke();
    const y1 = yOf(Math.max(k.open, k.close));
    const y2 = yOf(Math.min(k.open, k.close));
    ctx.fillRect(x - cw / 2, y1, cw, Math.max(1, y2 - y1));
  });

  ctx.strokeStyle = '#5fd4ff';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  let started = false;
  data.forEach((k, i) => {
    const v = ma(20, i);
    if (v === null) return;
    const x = padL + i * step + step / 2;
    const y = yOf(v);
    if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
  });
  ctx.stroke();

  const maxVol = Math.max(...data.map((k) => k.volume || 0), 1);
  data.forEach((k, i) => {
    const x = padL + i * step + step / 2;
    const h = ((k.volume || 0) / maxVol) * volH;
    ctx.fillStyle = k.close >= k.open ? 'rgba(255,93,93,.42)' : 'rgba(47,208,138,.42)';
    ctx.fillRect(x - cw / 2, volTop + volH - h, cw, h);
  });

  ctx.fillStyle = 'rgba(135,154,185,.75)';
  ctx.textAlign = 'left';
  ctx.fillText(data[0].date.slice(5), padL, H - 6);
  const lastLabel = data[data.length - 1].date.slice(5);
  ctx.textAlign = 'right';
  ctx.fillText(lastLabel, W - padR, H - 6);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#5fd4ff';
  ctx.fillText('MA20', W - padR - 34, top + 10);
}

/* ---------------- events ---------------- */
function bindEvents() {
  $$('.nav-item').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $$('[data-goto]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.goto)));

  $('#btnRefresh').addEventListener('click', async (e) => {
    e.target.disabled = true;
    e.target.textContent = '更新中…';
    try {
      await api('/api/refresh', { method: 'POST', body: JSON.stringify({ scope: 'market' }) });
      await loadOverview();
      toast('市场快照已更新');
    } catch (err) { toast(err.message, true); }
    e.target.disabled = false;
    e.target.textContent = '更新快照';
  });

  $('#refreshAll').addEventListener('click', async (e) => {
    e.target.disabled = true;
    e.target.textContent = '采集中…';
    try {
      const r = await api('/api/refresh', { method: 'POST', body: JSON.stringify({ scope: 'all' }) });
      toast(`采集完成：新增情报 ${r.intel?.inserted ?? 0} 条`);
      await Promise.all([loadOverview(), loadWatchQuick(), loadIntel().catch(() => {})]);
    } catch (err) { toast(err.message, true); }
    e.target.disabled = false;
    e.target.textContent = '刷新数据';
  });

  $('#intelSearch').addEventListener('click', loadIntel);
  $('#intelQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadIntel(); });
  ['#intelKind', '#intelDays', '#intelMin'].forEach((s) => $(s).addEventListener('change', loadIntel));

  $('#watchAdd').addEventListener('click', async () => {
    const code = $('#watchCode').value.trim();
    const name = $('#watchName').value.trim();
    if (!isSymbol(code)) return toast('请输入代码，如 600519 / 00700 / 105.AAPL', true);
    try {
      await api('/api/watchlist', { method: 'POST', body: JSON.stringify({ code, name }) });
      $('#watchCode').value = '';
      $('#watchName').value = '';
      toast('已加入自选');
      loadWatch();
      loadWatchQuick();
    } catch (err) { toast(err.message, true); }
  });

  $('#alertAdd').addEventListener('click', async () => {    const code = $('#alertCode').value.trim();
    const type = $('#alertType').value;
    const threshold = Number($('#alertThreshold').value);
    if (!isSymbol(code)) return toast('请输入代码，如 600519 / 00700 / 105.AAPL', true);
    if (!Number.isFinite(threshold) || threshold <= 0) return toast('请输入有效阈值', true);
    try {
      await api('/api/alerts', { method: 'POST', body: JSON.stringify({ code, type, threshold }) });
      $('#alertCode').value = '';
      $('#alertThreshold').value = '';
      toast('提醒已设置');
      loadAlerts();
    } catch (err) { toast(err.message, true); }
  });

  $('#portfolioReload').addEventListener('click', loadPortfolio);
  $('#portfolioSelect')?.addEventListener('change', (e) => {
    state.portfolioId = Number(e.target.value) || 1;
    localStorage.setItem('fi.portfolioId', String(state.portfolioId));
    loadPortfolio();
  });
  $('#portfolioAdd')?.addEventListener('click', createPortfolioFromUi);
  $('#rebalanceBtn')?.addEventListener('click', generateRebalance);
  $('#cashForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = Number($('#cashAmount').value);
    if (!Number.isFinite(amount) || amount === 0) return toast('金额必须是非零数字（正数入金，负数出金）', true);
    try {
      await api('/api/cashflows', {
        method: 'POST',
        body: JSON.stringify({
          portfolioId: state.portfolioId,
          date: $('#cashDate').value || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
          currency: $('#cashCurrency').value,
          amount,
          note: $('#cashNote').value.trim(),
        }),
      });
      $('#cashAmount').value = '';
      $('#cashNote').value = '';
      toast('资金流水已记录');
      loadPortfolio();
    } catch (err) {
      toast(err.message, true);
    }
  });
  $('#notifyBtn')?.addEventListener('click', enableNotifications);
  $('#pushBtn')?.addEventListener('click', () => enablePush());
  $('#tradeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = Object.fromEntries(fd.entries());
    body.price = Number(body.price);
    body.qty = Number(body.qty);
    body.fee = Number(body.fee || 0);
    body.portfolioId = state.portfolioId;
    if (!body.tradeDate) delete body.tradeDate;
    try {
      await api('/api/trades', { method: 'POST', body: JSON.stringify(body) });
      toast('交易已保存');
      e.target.reset();
      loadPortfolio();
      loadWatchQuick();
    } catch (err) { toast(err.message, true); }
  });

  $('#chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    sendChat($('#chatInput').value);
  });
  $('#chatInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChat($('#chatInput').value);
    }
  });
  $('#chatInput').addEventListener('input', (e) => {
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(120, e.target.scrollHeight)}px`;
  });

  $('#modalClose').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
  window.addEventListener('hashchange', () => {
    const tab = location.hash.slice(1);
    if (['overview', 'intel', 'watch', 'portfolio', 'assistant'].includes(tab) && tab !== state.currentTab) switchTab(tab);
  });
}

function tickClock() {
  const now = new Date();
  const bj = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  const el = $('#mktClock');
  if (el) el.textContent = `北京 ${bj}`;
}

async function init() {
  bindEvents();
  restoreChat();
  updateNotifyButton();
  initNetworkStatus();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        state.swRegistration = reg;
        return refreshPushButton();
      })
      .catch(() => {});
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'push-subscription-change' && state.push?.enabled) {
        enablePush(true).catch(() => {});
      }
    });
  }
  initPush();
  tickClock();
  setInterval(tickClock, 30000);
  try {
    state.config = await api('/api/config');
    state.llmEnabled = Boolean(state.config.llm?.enabled);
    if (state.llmEnabled) {
      $('#llmBadge').textContent = `AI · ${state.config.llm.model}`;
      $('#llmBadge').classList.add('ok');
      $('#llmToggleWrap').classList.remove('hidden');
    } else {
      $('#llmBadge').textContent = '规则分析';
    }
  } catch (err) {
    toast(`连接本地服务失败：${err.message}`, true);
  }
  await Promise.all([loadOverview(), loadWatchQuick()]);
  initAlertWatcher();
  const initial = location.hash.slice(1);
  if (['overview', 'intel', 'watch', 'portfolio', 'assistant'].includes(initial)) switchTab(initial);
  setInterval(loadOverview, 60000);
  setInterval(() => { if (state.currentTab === 'intel') loadIntel(); }, 90000);
}

init();
