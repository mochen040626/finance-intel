import { queryIntel, sentimentLabel } from './store.js';
import { expandQuery } from './synonyms.js';

const STOP = new Set(['的', '了', '在', '是', '和', '与', '及', '或', '对', '从', '到', '为', '将', '有', '无', '不', '也', '都', '就', '而', '被', '把', '让', '给', '于', '中', '上', '下', '个', '这', '那', '什么', '怎么', '如何', '哪些', '一个', '我们', '他们', '以及', '相关', '进行', '表示', '认为', '目前', '今日', '今天', '最近']);

export function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const tokens = [];
  for (const m of s.matchAll(/[a-z][a-z0-9.+-]*|\d+(?:\.\d+)?%?|[\u4e00-\u9fa5]+/g)) {
    const t = m[0];
    if (/^[\u4e00-\u9fa5]+$/.test(t)) {
      if (t.length === 1) {
        if (!STOP.has(t)) tokens.push(t);
      } else {
        for (let i = 0; i < t.length - 1; i++) {
          const bi = t.slice(i, i + 2);
          if (!STOP.has(bi)) tokens.push(bi);
        }
      }
    } else if (t.length >= 2 && !STOP.has(t)) {
      tokens.push(t);
    }
  }
  return tokens;
}

function termFreq(tokens) {
  const tf = new Map();
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
  return tf;
}

function scoreDocs(rows, qTokens) {
  const docs = rows.map((r) => {
    const titleTokens = tokenize(r.title);
    const bodyTokens = tokenize(r.body).slice(0, 400);
    const tokens = [...titleTokens, ...titleTokens, ...bodyTokens];
    return { row: r, tf: termFreq(tokens), dl: tokens.length };
  });
  const N = docs.length || 1;
  const avgdl = docs.reduce((a, d) => a + d.dl, 0) / N || 1;
  const df = new Map();
  for (const t of qTokens) df.set(t, docs.filter((d) => d.tf.has(t)).length);
  const k1 = 1.5;
  const b = 0.75;
  return docs.map((d) => {
    let score = 0;
    for (const t of qTokens) {
      const f = d.tf.get(t) || 0;
      if (!f) continue;
      const n = df.get(t) || 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.dl) / avgdl)));
    }
    return { row: d.row, score, tf: d.tf };
  });
}

function fallbackRanked(rows, limit) {
  return rows
    .slice()
    .sort((a, b) => b.importance - a.importance)
    .slice(0, limit)
    .map((r) => ({ ...r, relevance: 0, matchedTerms: [] }));
}

function normalize(scored, extra = {}) {
  const max = Math.max(1e-9, ...scored.map((s) => s.finalScore));
  return scored
    .slice()
    .sort((a, b) => b.finalScore - a.finalScore || b.row.importance - a.row.importance)
    .map((s) => ({
      ...s.row,
      relevance: Math.round((s.finalScore / max) * 100) / 100,
      rankScore: Math.round(s.finalScore * 10000) / 10000,
      matchedTerms: s.matchedTerms,
      ...extra,
    }));
}

/**
 * BM25 基线：中文用二元词，英文/数字用词元；标题权重 2。
 * 保留该函数用于离线评估对照，线上默认使用 bm25RankEnhanced。
 */
export function bm25Rank(rows, query, limit = 30) {
  const qTokens = [...new Set(tokenize(query))];
  if (!qTokens.length) return fallbackRanked(rows, limit);
  const scored = scoreDocs(rows, qTokens)
    .filter((s) => s.score > 0)
    .map((s) => ({ ...s, finalScore: s.score, matchedTerms: qTokens.filter((t) => s.tf.has(t)).slice(0, 12) }));
  return normalize(scored).slice(0, limit);
}

/**
 * 混合重排：原查询 BM25 为主，同义词/板块扩展得分为辅；再叠加时间衰减与重要度。
 * 不引入向量模型，规则可复现；now 可注入，便于离线评估。
 */
export function bm25RankEnhanced(rows, query, limit = 30, { now = Date.now(), halfLifeDays = 21, timeWeight = 0.3, importanceWeight = 0.12, expansionWeight = 0.35 } = {}) {
  const baseTokens = [...new Set(tokenize(query))];
  if (!baseTokens.length) return fallbackRanked(rows, limit);
  const expanded = expandQuery(query);
  const expTokens = [...new Set(tokenize(expanded.terms.join(' ')))];
  const baseScores = scoreDocs(rows, baseTokens);
  const expScores = expTokens.length ? scoreDocs(rows, expTokens) : [];
  const expMap = new Map(expScores.map((s) => [s.row, s.score]));
  const nowMs = typeof now === 'number' ? now : Date.parse(String(now).replace(' ', 'T')) || Date.now();
  const scored = baseScores
    .map((s) => {
      const exp = expMap.get(s.row) || 0;
      const base = s.score;
      const combined = base + expansionWeight * exp;
      if (combined <= 0) return null;
      const ts = Date.parse(String(s.row.publishedAt || '').replace(' ', 'T') + '+08:00');
      const ageDays = Number.isFinite(ts) ? Math.max(0, (nowMs - ts) / 86400000) : 365;
      const recency = Math.exp((-Math.LN2 * ageDays) / Math.max(1, halfLifeDays));
      const importance = Number(s.row.importance) || 0;
      const finalScore = combined * (1 + timeWeight * recency + importanceWeight * importance);
      const terms = [...new Set([...baseTokens, ...expTokens])].filter((t) => s.tf.has(t));
      return { ...s, finalScore, matchedTerms: terms.slice(0, 16), baseScore: base, expandedScore: exp };
    })
    .filter(Boolean);
  return normalize(scored, {
    ranking: {
      mode: 'enhanced',
      sectors: expanded.sectors,
      expansionGroups: expanded.groups,
      expandedTerms: expTokens.filter((t) => !baseTokens.includes(t)).slice(0, 20),
    },
  }).slice(0, limit);
}

function rankRows(rows, query, limit, mode = 'enhanced', opts = {}) {
  if (!query) return rows.slice(0, limit).map((r) => ({ ...r, relevance: Math.round(r.importance * 100) / 100, matchedTerms: [] }));
  if (mode === 'baseline') return bm25Rank(rows, query, limit);
  return bm25RankEnhanced(rows, query, limit, opts);
}

function buildTimeline(rows) {
  const byDate = new Map();
  for (const r of rows) {
    const date = r.publishedAt.slice(0, 10);
    if (!byDate.has(date)) byDate.set(date, { date, items: 0, sentiment: 0, maxImportance: 0, titles: [] });
    const b = byDate.get(date);
    b.items += 1;
    b.sentiment += r.sentiment;
    b.maxImportance = Math.max(b.maxImportance, r.importance);
    if (b.titles.length < 3) b.titles.push({ title: r.title, sentiment: r.sentiment, source: r.source, url: r.url });
  }
  return [...byDate.values()]
    .map((b) => ({ ...b, sentiment: b.sentiment / Math.max(1, b.items) }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

function citationsOf(rows) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const key = r.url || r.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ source: r.source, title: r.title, url: r.url, publishedAt: r.publishedAt });
    if (out.length >= 8) break;
  }
  return out;
}

const EVENT_RULES = [
  { type: '风险', re: /立案|处罚|退市|违约|爆雷|诉讼|冻结|召回|下调评级|风险提示|亏损|暴跌/ },
  { type: '并购回购', re: /重组|并购|收购|股权|定增|回购|增持|减持|分红|要约/ },
  { type: '业绩', re: /业绩|财报|季报|年报|营收|净利|预增|预减|扭亏|超预期|低于预期/ },
  { type: '人事', re: /董事|高管|辞职|离任|任命|CEO|总裁|创始人/ },
  { type: '宏观', re: /美联储|FOMC|CPI|PPI|GDP|PMI|关税|汇率|加息|降息|鲍威尔|非农/ },
  { type: '政策', re: /国常会|政治局|证监会|央行|发改委|财政部|工信部|商务部|监管|补贴|降准|专项债|试点/ },
  { type: '资金', re: /净流入|净流出|主力|北向|融资余额|成交额|涨停|跌停|换手率/ },
  { type: '产品技术', re: /发布|新品|芯片|大模型|机器人|技术|突破|量产|交付|订单|中标/ },
  { type: '合作', re: /合作|签约|战略协议|联合|携手/ },
];

export function eventTypeOf(row) {
  const text = `${row.title || ''} ${row.body || ''}`;
  for (const rule of EVENT_RULES) if (rule.re.test(text)) return rule.type;
  return '其他';
}

function addNode(map, id, type, label, extra = {}) {
  if (!map.has(id)) map.set(id, { id, type, label, count: 0, ...extra });
  const n = map.get(id);
  n.count += 1;
  return n;
}

function addEdge(map, from, to, type, evidenceId = null) {
  const key = `${from}→${to}:${type}`;
  if (!map.has(key)) map.set(key, { from, to, type, weight: 0, evidence: [] });
  const e = map.get(key);
  e.weight += 1;
  if (evidenceId && e.evidence.length < 3) e.evidence.push(evidenceId);
}

/**
 * 证据图谱：情报 → 标的 / 板块 / 事件，并输出按事件类型聚合的关键事件链。
 */
export function buildEvidenceGraph(rows, symbol = null, { maxEvents = 20 } = {}) {
  const top = [...rows].sort((a, b) => b.importance - a.importance).slice(0, maxEvents);
  const nodes = new Map();
  const edges = new Map();
  const chainItems = [];
  for (const r of top) {
    const intelId = `intel:${r.id}`;
    addNode(nodes, intelId, 'intel', String(r.title || '').slice(0, 60), {
      date: r.publishedAt?.slice(0, 10),
      importance: r.importance,
      sentiment: r.sentiment,
      source: r.source,
      url: r.url,
    });
    const event = eventTypeOf(r);
    addNode(nodes, `event:${event}`, 'event', event);
    addEdge(edges, intelId, `event:${event}`, 'event', r.id);
    const sectors = (r.sectors || []).length ? r.sectors : ['其他'];
    for (const sector of sectors.slice(0, 4)) {
      addNode(nodes, `sector:${sector}`, 'sector', sector);
      addEdge(edges, intelId, `sector:${sector}`, 'sector', r.id);
    }
    for (const s of (r.symbols || []).slice(0, 4)) {
      const code = typeof s === 'string' ? s : s.code;
      if (!code) continue;
      const name = typeof s === 'string' ? code : s.name || code;
      addNode(nodes, `symbol:${code}`, 'symbol', name, { code });
      addEdge(edges, intelId, `symbol:${code}`, 'symbol', r.id);
      for (const sector of sectors.slice(0, 2)) addEdge(edges, `symbol:${code}`, `sector:${sector}`, 'belongs');
    }
    chainItems.push({
      id: r.id,
      date: r.publishedAt?.slice(0, 10),
      publishedAt: r.publishedAt,
      event,
      title: r.title,
      source: r.source,
      url: r.url,
      importance: r.importance,
      sentiment: r.sentiment,
      sectors,
      symbols: (r.symbols || []).map((s) => (typeof s === 'string' ? s : s.code)).filter(Boolean),
    });
  }
  const byEvent = new Map();
  for (const item of chainItems) {
    if (!byEvent.has(item.event)) byEvent.set(item.event, { event: item.event, count: 0, items: [], sectors: new Set(), sentiment: 0 });
    const b = byEvent.get(item.event);
    b.count += 1;
    b.sentiment += item.sentiment || 0;
    for (const s of item.sectors) b.sectors.add(s);
    b.items.push(item);
  }
  const eventChains = [...byEvent.values()]
    .map((b) => ({
      event: b.event,
      count: b.count,
      sentiment: Math.round((b.sentiment / Math.max(1, b.count)) * 100) / 100,
      sectors: [...b.sectors].slice(0, 5),
      items: b.items.sort((a, b2) => b2.importance - a.importance).slice(0, 4),
    }))
    .sort((a, b) => b.count - a.count);
  return {
    center: symbol,
    nodes: [...nodes.values()].slice(0, 80),
    edges: [...edges.values()].sort((a, b) => b.weight - a.weight).slice(0, 160),
    eventChains,
    topEvents: chainItems.sort((a, b) => b.importance - a.importance).slice(0, 12),
  };
}

export function evidenceChain(symbol, days = 30, { query = null, limit = 30, rankMode = 'enhanced', now } = {}) {
  const rows = queryIntel({ symbol, days, limit: 300 });
  const ranked = rankRows(rows, query, limit, rankMode, now ? { now } : {});
  const totalW = rows.reduce((a, r) => a + Math.max(0.2, r.importance), 0) || 1;
  const sentiment = rows.reduce((a, r) => a + r.sentiment * Math.max(0.2, r.importance), 0) / totalW;
  const keyEvents = rows
    .slice()
    .sort((a, b) => b.importance - a.importance)
    .slice(0, 5)
    .map((r) => ({ title: r.title, source: r.source, url: r.url, publishedAt: r.publishedAt, importance: r.importance, sentiment: r.sentiment }));
  const dates = rows.map((r) => r.publishedAt.slice(0, 10)).sort();
  const graph = buildEvidenceGraph(ranked.length ? ranked : rows, symbol, { maxEvents: 20 });
  return {
    symbol,
    days,
    query,
    rankMode: query ? rankMode : 'importance',
    expandedTerms: ranked[0]?.ranking?.expandedTerms || [],
    count: rows.length,
    sentiment,
    sentimentLabel: sentimentLabel(sentiment),
    positive: rows.filter((r) => r.sentiment >= 0.25).length,
    negative: rows.filter((r) => r.sentiment <= -0.25).length,
    neutral: rows.filter((r) => r.sentiment > -0.25 && r.sentiment < 0.25).length,
    coverage: dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null,
    top: ranked.slice(0, Math.min(limit, 12)),
    timeline: buildTimeline(rows).slice(0, 15),
    keyEvents,
    citations: citationsOf(ranked.length ? ranked : rows),
    graph,
  };
}

export function searchEvidence({ query = '', symbol = null, sector = null, days = 30, minImportance = 0, limit = 30, rankMode = 'enhanced', now } = {}) {
  const rows = queryIntel({ symbol, sector, days, minImportance, limit: 400 });
  const ranked = rankRows(rows, query, limit, rankMode, now ? { now } : {});
  return {
    query,
    symbol,
    sector,
    days,
    rankMode: query ? rankMode : 'importance',
    expandedTerms: ranked[0]?.ranking?.expandedTerms || [],
    count: ranked.length,
    total: rows.length,
    items: ranked,
    citations: citationsOf(ranked),
    graph: buildEvidenceGraph(ranked, symbol, { maxEvents: 20 }),
  };
}
