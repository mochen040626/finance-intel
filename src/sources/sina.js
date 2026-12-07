import { fetchJson } from '../http.js';
import { config } from '../config.js';
import { num, normalizeTime, sleep, stripHtml } from '../utils.js';

const FEED = 'https://zhibo.sina.com.cn/api/zhibo/feed';

export async function liveFeed({ page = 1, size = 50 } = {}) {
  const url = `${FEED}?page=${page}&page_size=${size}&zhibo_id=152&tag_id=0&dire=f&dpc=1&_=${Date.now()}`;
  const json = await fetchJson(url, { extraHeaders: { Referer: 'https://finance.sina.com.cn/7x24/' } });
  const list = json?.result?.data?.feed?.list || [];
  return list.map((it) => {
    const text = stripHtml(it.rich_text || '');
    const m = text.match(/^【([^】]+)】([\s\S]*)$/);
    const title = m ? m[1] : text.slice(0, 60);
    const body = m ? m[2].trim() : text;
    const tags = Array.isArray(it.tag) ? it.tag.map((t) => t.name).filter(Boolean) : [];
    return {
      id: `live:${it.id}`,
      kind: 'live',
      source: '新浪财经 7×24',
      title: title || body.slice(0, 40),
      body,
      url: 'https://finance.sina.com.cn/7x24/',
      published_at: normalizeTime(it.create_time || it.update_time),
      extra: { tags },
    };
  }).filter((x) => x.title);
}

// 新浪行业板块（GBK）：资金流接口被限流时用于展示板块涨跌与领涨股
export async function sinaIndustries() {
  const res = await fetch('https://vip.stock.finance.sina.com.cn/q/view/newSinaHy.php', {
    headers: { 'User-Agent': config.ua, Referer: 'https://finance.sina.com.cn/' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`新浪行业 ${res.status}`);
  const buf = await res.arrayBuffer();
  const text = new TextDecoder('gbk').decode(buf);
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('新浪行业数据格式异常');
  const obj = JSON.parse(text.slice(start, end + 1));
  return Object.values(obj).map((v) => {
    const p = String(v).split(',');
    return {
      code: p[0],
      name: p[1],
      count: num(p[2], 0),
      avgPrice: num(p[3]),
      changePct: num(p[5]),
      volume: num(p[6]),
      amount: num(p[7]),
      leaderSymbol: p[8],
      leaderChangePct: num(p[9]),
      leaderName: p[12],
    };
  }).filter((x) => x.name && Number.isFinite(x.changePct));
}

// 新浪全 A 股列表（仅代码/名称），东财列表接口不可用时兜底
export async function allStocksSina() {
  const rows = [];
  const seen = new Set();
  for (let page = 1; page <= 80; page++) {
    const url = `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=${page}&num=100&sort=symbol&asc=1&node=hs_a`;
    let data;
    try {
      data = await fetchJson(url, { extraHeaders: { Referer: 'https://vip.stock.finance.sina.com.cn/' } });
    } catch {
      break;
    }
    if (!Array.isArray(data) || !data.length) break;
    for (const r of data) {
      const code = String(r.code || '');
      if (!/^\d{6}$/.test(code) || seen.has(code)) continue;
      seen.add(code);
      rows.push({
        code,
        market: String(r.symbol || '').startsWith('sh') ? 1 : 0,
        name: r.name,
        industry: null,
      });
    }
    if (data.length < 100) break;
    await sleep(200);
  }
  return rows;
}

