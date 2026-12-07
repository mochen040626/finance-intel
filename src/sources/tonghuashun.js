import { fetchJson } from '../http.js';
import { stripHtml, toBeijing } from '../utils.js';

const FEED = 'https://news.10jqka.com.cn/tapp/news/push/stock/';

function unixToBj(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return toBeijing();
  return toBeijing(new Date(n * 1000));
}

export async function thsNews({ size = 40 } = {}) {
  const url = `${FEED}?page=1&tag=&track=website&pagesize=${size}&_=${Date.now()}`;
  const json = await fetchJson(url, { extraHeaders: { Referer: 'https://news.10jqka.com.cn/' } });
  const list = json?.data?.list || [];
  return list
    .map((n) => {
      const tags = Array.isArray(n.tags) ? n.tags.map((t) => t.name).filter(Boolean) : [];
      return {
        id: `ths:${n.id}`,
        kind: 'live',
        source: '同花顺快讯',
        title: stripHtml(n.title || n.short || ''),
        body: stripHtml(n.digest || n.short || ''),
        url: n.url || n.appUrl || '',
        published_at: unixToBj(n.ctime || n.rtime),
        extra: { tags, seq: n.seq },
      };
    })
    .filter((x) => x.title && x.title.length >= 4);
}
