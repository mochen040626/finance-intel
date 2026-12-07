// 真实接口冒烟测试：需要本地服务已启动（npm start）。
// 会写入少量测试数据并在结束时清理。
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';

const results = [];
let failed = 0;

async function call(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) throw new Error(`${path} → ${json.error || res.status}`);
  return json.data;
}

async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Date.now() - t0, detail });
    console.log(`PASS  ${name}  ${Date.now() - t0}ms  ${detail || ''}`);
  } catch (err) {
    failed++;
    results.push({ name, ok: false, ms: Date.now() - t0, error: err.message });
    console.log(`FAIL  ${name}  ${err.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  console.log(`冒烟测试：${BASE}\n`);
  await check('健康检查', async () => {
    const h = await call('/api/health');
    assert(h.version, 'missing version');
    assert(h.collector.tagger?.globalEntities > 0, '缺少全球实体表');
    assert(h.collector.tagger.globalEntities >= 110, `全球实体仅 ${h.collector.tagger.globalEntities} 家`);
    assert(h.filings?.parserVersion, '缺少公告解析器状态');
    assert(typeof h.filings.pdfOcr?.supported === 'boolean', '缺少 PDF OCR 状态');
    assert(h.features.includes('pdf-ocr') && h.features.includes('sec-sections'), '缺少新能力标记');
    return `证券 ${h.collector.securities} / 情报 ${h.collector.intel} / 全球实体 ${h.collector.tagger.globalEntities} / 已解析公告 ${h.filings.parsed} / PDF OCR ${h.filings.pdfOcr.supported ? '可用' : '不支持'}`;
  });

  await check('PWA 资源', async () => {
    const manifest = await fetch(`${BASE}/manifest.webmanifest`);
    const sw = await fetch(`${BASE}/sw.js`);
    const icon = await fetch(`${BASE}/icon.svg`);
    const offline = await fetch(`${BASE}/offline.html`);
    assert(manifest.ok && sw.ok && icon.ok && offline.ok, '静态资源缺失');
    const m = await manifest.json();
    assert(m.name && m.start_url, 'manifest 内容不完整');
    const swText = await sw.text();
    assert(swText.includes("'push'") && swText.includes('showNotification'), 'Service Worker 缺少 push 处理');
    const offlineText = await offline.text();
    assert(offlineText.includes('离线'), '离线壳内容异常');
    return `${m.short_name} / sw / icon / offline`;
  });

  await check('Web Push 状态/降级', async () => {
    const s = await call('/api/push/vapid');
    assert(typeof s.enabled === 'boolean', '推送状态异常');
    if (!s.enabled) {
      const r = await fetch(`${BASE}/api/push/test`, { method: 'POST' });
      assert(r.status === 503, `未配置 VAPID 时 test 应返回 503，实际 ${r.status}`);
      return `显式降级：${s.reason}`;
    }
    return `已配置 VAPID，订阅 ${s.subscriptions} 个`;
  });

  await check('市场概览', async () => {
    const m = await call('/api/market/overview');
    assert(m.indices?.length >= 5, '指数不足');
    assert(m.regime?.label, '缺少风向');
    return `${m.regime.label} ${m.regime.score} 分，情报 ${m.newsCount} 条`;
  });

  await check('个股行情', async () => {
    const q = await call('/api/quote?codes=600519');
    assert(q[0]?.price > 0, '无价格');
    return `${q[0].name} ${q[0].price}`;
  });

  await check('全球行情', async () => {
    const q = await call('/api/quote?codes=00700,105.AAPL');
    assert(q.length === 2, '全球行情数量不足');
    assert(q.some((x) => x.currency === 'HKD'), '缺少港股');
    assert(q.some((x) => x.currency === 'USD'), '缺少美股');
    return q.map((x) => `${x.name} ${x.price}${x.currency}`).join(' / ');
  });

  await check('K线与技术指标', async () => {
    const k = await call('/api/kline?code=600519&limit=120');
    assert(k.data?.length >= 100, 'K线不足');
    return `${k.data.length} 根`;
  });

  await check('个股分析包', async () => {
    const d = await call('/api/stock/600519');
    assert(d.advice?.composite >= 0, '缺少建议');
    assert(d.technical?.levels?.support > 0, '缺少支撑位');
    return `综合 ${d.advice.composite}，${d.advice.verdict.label}`;
  });

  await check('情报检索', async () => {
    const d = await call('/api/intel?days=3&limit=10');
    assert(d.rows.length > 0, '情报为空');
    return `${d.rows.length} 条，总入库 ${d.stats.total}`;
  });

  await check('财联社电报', async () => {
    const d = await call('/api/intel?kind=live&days=1&limit=200');
    const rows = d.rows.filter((r) => r.source === '财联社电报');
    assert(rows.length > 0, '未采集到财联社电报');
    assert(rows.some((r) => String(r.url || '').includes('cls.cn/detail/')), '缺少原文链接');
    return `${rows.length} 条，首条 ${rows[0].publishedAt}`;
  });

  await check('证据链', async () => {
    const d = await call('/api/evidence?symbol=600519&days=30&limit=10');
    assert(Array.isArray(d.citations), '缺少来源引用');
    assert(Array.isArray(d.timeline), '缺少时间线');
    assert(Array.isArray(d.graph?.eventChains) && d.graph.eventChains.length > 0, '缺少事件图谱');
    assert(d.graph.nodes.some((n) => n.type === 'event'), '图谱缺少事件节点');
    return `${d.count} 条，引用 ${d.citations.length} 个，事件链 ${d.graph.eventChains.length} 组`;
  });

  await check('港美股证据链', async () => {
    const tencent = await call('/api/evidence?symbol=116.00700&days=180&limit=5');
    assert(tencent.count > 0, '腾讯控股无证据');
    assert(tencent.citations.length > 0, '腾讯控股缺少引用');
    const nvda = await call('/api/evidence?symbol=105.NVDA&days=180&limit=5');
    assert(nvda.count > 0, '英伟达无证据');
    return `116.00700 ${tencent.count} 条 / 105.NVDA ${nvda.count} 条`;
  });

  await check('港美股公告源', async () => {
    const aapl = await call('/api/intel?symbol=105.AAPL&days=180&limit=50');
    const sec = aapl.rows.filter((r) => r.source === 'SEC EDGAR');
    assert(sec.length > 0, '缺少 SEC 公告');
    assert(sec.some((r) => String(r.url || '').startsWith('https://www.sec.gov/Archives/')), 'SEC 公告链接异常');
    const tencent = await call('/api/intel?symbol=116.00700&days=180&limit=50');
    const hkex = tencent.rows.filter((r) => r.source === '港交所披露易');
    assert(hkex.length > 0, '缺少港交所公告');
    assert(hkex.some((r) => String(r.url || '').includes('hkexnews.hk')), '港交所公告链接异常');
    return `SEC ${sec.length} 条 / 港交所 ${hkex.length} 条`;
  });

  await check('扩充实体行情', async () => {
    const q = await call('/api/quote?codes=116.00941,105.SMCI,106.GE');
    assert(q.length === 3, '扩充实体行情数量不足');
    assert(q.every((x) => x.price > 0), '扩充实体缺少价格');
    return q.map((x) => `${x.name} ${x.price}${x.currency}`).join(' / ');
  });

  await check('公告全文解析', async () => {
    const r = await call('/api/filings/parse', { method: 'POST', body: JSON.stringify({ symbol: '106.MCD', limit: 3 }) });
    const list = await call('/api/filings?symbol=106.MCD&limit=10');
    const parsed = list.items.filter((x) => x.status === 'parsed' && x.parsed?.metrics?.length);
    assert(parsed.length > 0, `没有解析出财报科目（本次检查 ${r.checked} 条，成功 ${r.parsed} 条，降级 ${r.unsupported} 条，失败 ${r.errors} 条）`);
    assert(parsed[0].url.startsWith('https://www.sec.gov/Archives/'), 'SEC 原文链接异常');
    assert(parsed[0].parsed.metrics.length > 0, '财报科目为空');
    const rev = parsed[0].parsed.metrics.find((m) => m.key === 'revenue');
    return `${parsed.length} 条可追溯，${rev ? `${rev.label} ${rev.values[0].value}` : parsed[0].summary}`;
  });

  await check('自然语言-大盘', async () => {
    const r = await call('/api/ask', { method: 'POST', body: JSON.stringify({ q: '今天市场怎么样', useLLM: false }) });
    assert(r.intent === 'market', `意图错误 ${r.intent}`);
    return r.answer.slice(0, 40);
  });

  await check('自然语言-个股分析', async () => {
    const r = await call('/api/ask', { method: 'POST', body: JSON.stringify({ q: '分析一下宁德时代', useLLM: false }) });
    assert(r.intent === 'advice', `意图错误 ${r.intent}`);
    assert(r.data?.verdict, '缺少结论');
    return `${r.data.verdict.label} / ${r.data.composite} 分`;
  });

  await check('自然语言-港股', async () => {
    const r = await call('/api/ask', { method: 'POST', body: JSON.stringify({ q: '腾讯控股多少钱', useLLM: false }) });
    assert(r.intent === 'quote', `意图错误 ${r.intent}`);
    assert(r.answer.includes('港元'), '未按港元展示');
    return r.answer.split('\n')[0].slice(0, 40);
  });

  await check('自然语言-港美股情报', async () => {
    const r = await call('/api/ask', { method: 'POST', body: JSON.stringify({ q: '英伟达最近有什么消息', useLLM: false }) });
    assert(r.intent === 'intel', `意图错误 ${r.intent}`);
    assert((r.data?.rows?.length || 0) > 0, '未引用英伟达情报');
    assert((r.data?.evidence?.citations?.length || 0) > 0, '缺少来源引用');
    return `${r.data.rows.length} 条，引用 ${r.data.evidence.citations.length} 个`;
  });

  await check('自然语言-情报', async () => {
    const r = await call('/api/ask', { method: 'POST', body: JSON.stringify({ q: '今天有什么重要消息', useLLM: false }) });
    assert(r.intent === 'intel', `意图错误 ${r.intent}`);
    return `${r.data?.count ?? 0} 条`;
  });

  let tradeId = null;
  const extraTradeIds = [];
  await check('记账→持仓→回滚', async () => {
    const r = await call('/api/ask', { method: 'POST', body: JSON.stringify({ q: '记录买入 000001 100股 10元', useLLM: false }) });
    assert(r.intent === 'trade', `意图错误 ${r.intent}`);
    const trades = await call('/api/trades?limit=50');
    const t = trades.find((x) => x.note === '自然语言记录' && x.code === '000001');
    assert(t, '交易未落库');
    tradeId = t.id;
    const p = await call('/api/portfolio');
    assert(p.positions.some((x) => x.code === '000001'), '持仓未体现');
    return `交易 #${t.id}，持仓 ${p.positions.find((x) => x.code === '000001').qty} 股`;
  });

  await check('港美股账本·汇率·组合风险', async () => {
    for (const t of [
      { code: '116.00700', name: '腾讯控股', price: 380, qty: 100 },
      { code: '105.AAPL', name: '苹果', price: 350, qty: 10 },
    ]) {
      const r = await call('/api/trades', { method: 'POST', body: JSON.stringify({ ...t, side: 'buy', tradeDate: '2026-11-16', note: '冒烟测试' }) });
      extraTradeIds.push(r.id);
    }
    const p = await call('/api/portfolio');
    assert(p.totals.currency === 'CNY', '合计口径不是 CNY');
    assert(p.totals.mixedCurrency === true, '未识别多币种');
    assert(p.totals.fx?.rates?.USD > 0 && p.totals.fx?.rates?.HKD > 0, '缺少汇率');
    assert(p.positions.some((x) => x.code === '116.00700' && x.currency === 'HKD'), '港股持仓缺失');
    const risk = await call('/api/portfolio/risk');
    assert(risk.available, risk.reason || '组合风险不可用');
    assert(risk.metrics.volatility >= 0, '缺少波动率');
    assert(risk.benchmark?.available, `混合市场基准不可用：${risk.benchmark?.reason || '未知'}`);
    assert(risk.benchmark.components.some((c) => c.market === '港股'), '基准缺少港股');
    assert(risk.benchmark.components.some((c) => c.market === '美股'), '基准缺少美股');
    return `市值 ${p.totals.marketValue} CNY，波动 ${risk.metrics.volatility}%，基准 ${risk.benchmark.label}`;
  });

  let multi = { portfolioId: null, flowId: null, tradeId: null };
  await check('多组合·现金·TWR/MWR·再平衡', async () => {
    const pf = await call('/api/portfolios', { method: 'POST', body: JSON.stringify({ name: `冒烟组合-${Date.now()}` }) });
    multi.portfolioId = pf.id;
    const flow = await call('/api/cashflows', {
      method: 'POST',
      body: JSON.stringify({ portfolioId: pf.id, date: '2026-01-05', currency: 'CNY', amount: 200000, note: '冒烟入金' }),
    });
    multi.flowId = flow.id;
    const trade = await call('/api/trades', {
      method: 'POST',
      body: JSON.stringify({ portfolioId: pf.id, code: '600519', name: '贵州茅台', side: 'buy', price: 1400, qty: 100, fee: 5, tradeDate: '2026-01-05', note: '冒烟组合' }),
    });
    multi.tradeId = trade.id;
    const p = await call(`/api/portfolio?portfolio=${pf.id}`);
    assert(p.totals.portfolioId === pf.id, '组合 ID 不一致');
    assert(p.cash.tracked, '现金流水未生效');
    assert(Math.abs(p.cash.totalCny - 59995) < 1, `现金余额异常 ${p.cash.totalCny}`);
    const perf = await call(`/api/portfolio/performance?portfolio=${pf.id}&days=180`);
    assert(perf.available, perf.reason || '收益序列不可用');
    assert(perf.twr.available, `TWR 不可用：${perf.twr.reason || ''}`);
    assert(perf.mwr.available, `MWR 不可用：${perf.mwr.reason || ''}`);
    assert(perf.benchmark.available, `基准不可用：${perf.benchmark.reason || ''}`);
    const rb = await call('/api/portfolio/rebalance', {
      method: 'POST',
      body: JSON.stringify({ portfolioId: pf.id, targets: [{ code: '510300', weight: 60 }, { code: '600519', weight: 30 }], cashReservePct: 10 }),
    });
    assert(rb.available, rb.reason || '再平衡不可用');
    assert(rb.actions.length > 0, '再平衡清单为空');
    const rbFees = await call('/api/portfolio/rebalance', {
      method: 'POST',
      body: JSON.stringify({
        portfolioId: pf.id,
        targets: [{ code: '510300', weight: 60 }, { code: '600519', weight: 40 }],
        maxWeightPct: 35,
        fees: { buyBps: 10, sellBps: 10, sellTaxBps: 5, minFeeCny: 5 },
      }),
    });
    assert(rbFees.available, rbFees.reason || '费用/上限再平衡不可用');
    assert(rbFees.feesEstimated && rbFees.estimatedFeesCny > 0, '交易费用未估算');
    assert(rbFees.constraints.maxWeightPct === 35, '单票上限未生效');
    assert(rbFees.normalizedWeights.every((x) => x.weight <= 35.0001), '单票权重超过上限');
    const rbSector = await call('/api/portfolio/rebalance', {
      method: 'POST',
      body: JSON.stringify({ portfolioId: pf.id, mode: 'sectorNeutral', targets: [{ code: '510300', weight: 50 }, { code: '600519', weight: 50 }] }),
    });
    assert(rbSector.available, rbSector.reason || '行业中性再平衡不可用');
    assert(rbSector.strategy.mode === 'sectorNeutral', '行业中性模式未返回');
    assert(rbSector.strategy.weights.length === 2, '行业中性目标数量异常');
    const rbRisk = await call('/api/portfolio/rebalance', {
      method: 'POST',
      body: JSON.stringify({ portfolioId: pf.id, mode: 'riskParity', targets: [{ code: '510300', weight: 50 }, { code: '600519', weight: 50 }] }),
    });
    assert(rbRisk.available, rbRisk.reason || '风险平价再平衡不可用');
    assert(rbRisk.strategy.weights.length >= 2, '风险平价目标不足');
    const perfHist = await call(`/api/portfolio/performance?portfolio=${pf.id}&days=180&benchmark=historical`);
    assert(perfHist.available, perfHist.reason || '历史权重收益不可用');
    assert(perfHist.benchmark.weightsMode === 'historical', `基准权重模式异常：${perfHist.benchmark.weightsMode}`);
    return `TWR ${perf.twr.value}% / MWR ${perf.mwr.value}% / 基准 ${perf.benchmark.label} ${perf.benchmark.return}% / 调整 ${rb.actions.length} 项 / 费用 ¥${rbFees.estimatedFeesCny}`;
  });

  await check('历史汇率', async () => {
    const h = await call('/api/fx/history?currency=USD&days=60');
    assert(h.available && h.rows.length >= 20, 'USD/CNH 历史汇率不足');
    const last = h.rows[h.rows.length - 1];
    assert(last.rate > 0, '汇率异常');
    return `${h.rows.length} 天，${last.date} ${last.rate}（${h.source}）`;
  });

  await check('审计日志只读与导出', async () => {
    const a = await call('/api/audit?limit=5');
    assert(Array.isArray(a.items), '审计日志异常');
    const r = await fetch(`${BASE}/api/audit/export?format=csv&limit=5`);
    assert(r.ok, `审计导出失败 ${r.status}`);
    const text = await r.text();
    assert(text.startsWith('id,created_at,actor,action,target,ok,payload,result'), '审计 CSV 表头异常');
    assert(r.headers.get('x-audit-count') !== null, '缺少导出条数响应头');
    return `${a.items.length} 条，写工具 ${a.writeEnabled ? '已开启' : '默认关闭'}，CSV ${text.length} 字节`;
  });

  let alertId = null;
  await check('提醒创建→检查→删除', async () => {
    const a = await call('/api/alerts', { method: 'POST', body: JSON.stringify({ code: '000001', type: 'price_below', threshold: 0.01 }) });
    alertId = a.id;
    const c = await call('/api/alerts/check', { method: 'POST' });
    assert(Array.isArray(c.triggered), '检查返回异常');
    const list = await call('/api/alerts');
    assert(list.some((x) => x.id === a.id), '提醒未落库');
    const status = await call('/api/alerts/status');
    assert(status.scheduler && typeof status.note === 'string', '提醒状态接口异常');
    return `提醒 #${a.id}，检查 ${c.checked} 条，离线 tick ${status.tick ? status.tick.at : '未运行'}`;
  });

  await check('自选增加→查询→删除（港股）', async () => {
    await call('/api/watchlist', { method: 'POST', body: JSON.stringify({ code: '00700', name: '腾讯控股' }) });
    const rows = await call('/api/watchlist?signals=0');
    assert(rows.some((x) => x.code === '116.00700'), '港股自选未添加');
    await call('/api/watchlist/116.00700', { method: 'DELETE' });
    return '116.00700';
  });

  await check('回测', async () => {
    const bt = await call('/api/backtest?code=600519&days=500');
    assert(bt.available, bt.message || '回测不可用');
    assert(bt.trades >= 1, '没有产生交易');
    return `${bt.trades} 次，收益 ${bt.totalReturn}% vs 基准 ${bt.benchmarkReturn}%`;
  });

  await check('简报生成', async () => {
    const b = await call('/api/brief/generate', { method: 'POST', body: JSON.stringify({ force: true }) });
    assert(b.summary, '简报为空');
    return b.date;
  });

  // 清理测试数据
  try {
    if (multi.tradeId) await call(`/api/trades/${multi.tradeId}`, { method: 'DELETE' });
    if (multi.flowId) await call(`/api/cashflows/${multi.flowId}`, { method: 'DELETE' });
    if (multi.portfolioId) await call(`/api/portfolios/${multi.portfolioId}`, { method: 'DELETE' });
    if (tradeId) await call(`/api/trades/${tradeId}`, { method: 'DELETE' });
    for (const id of extraTradeIds) await call(`/api/trades/${id}`, { method: 'DELETE' });
    if (alertId) await call(`/api/alerts/${alertId}`, { method: 'DELETE' });
    console.log('\n测试数据已清理');
  } catch (err) {
    console.log(`\n清理失败：${err.message}`);
  }

  console.log(`\n结果：${results.filter((r) => r.ok).length} 通过 / ${failed} 失败`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
