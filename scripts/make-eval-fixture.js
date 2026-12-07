#!/usr/bin/env node
// 从本地真实情报库生成离线检索评估集：查询 → 期望文档 ID，语料保存标题与截断正文。
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/config.js';
import { db } from '../src/db.js';
import { safeJson } from '../src/utils.js';

const QUERIES = [
  { query: '芯片', goldTerms: ['半导体', '芯片', '晶圆', '集成电路', '光刻', '封测'] },
  { query: '半导体', goldTerms: ['半导体', '芯片', '晶圆', '集成电路', '光刻', '封测'] },
  { query: 'AI', goldTerms: ['人工智能', 'AI', '大模型', '算力', 'GPU', '智能体'] },
  { query: '大模型', goldTerms: ['人工智能', '大模型', '算力', 'AI', 'GPU'] },
  { query: '金价', goldTerms: ['黄金', '金价', '贵金属'] },
  { query: '油价', goldTerms: ['原油', '油价', 'OPEC', '布伦特', 'WTI'] },
  { query: '楼市', goldTerms: ['房地产', '楼市', '房企', '地产', '房贷'] },
  { query: '人形机器人', goldTerms: ['机器人', '人形机器人', '减速器', '灵巧手'] },
  { query: '动力电池', goldTerms: ['新能源车', '锂电', '动力电池', '电动车', '固态电池'] },
  { query: '光伏组件', goldTerms: ['光伏', '硅料', '硅片', '组件', '逆变器'] },
  { query: '美联储', goldTerms: ['美联储', 'FOMC', '加息', '鲍威尔'] },
  { query: '英伟达', goldTerms: ['英伟达', 'NVIDIA', 'NVDA', '黄仁勋'] },
  { query: '腾讯', goldTerms: ['腾讯控股', '腾讯音乐', '腾讯'] },
  { query: '比亚迪', goldTerms: ['比亚迪', 'BYD'] },
];

function matches(doc, terms) {
  const text = `${doc.title} ${doc.body}`.toLowerCase();
  return terms.some((t) => text.includes(String(t).toLowerCase()));
}

const rows = db.prepare('SELECT * FROM intel ORDER BY published_at DESC').all();
const docs = rows.map((r) => ({
  id: r.id,
  kind: r.kind,
  source: r.source,
  title: String(r.title || '').slice(0, 200),
  body: String(r.body || '').slice(0, 400),
  publishedAt: r.published_at,
  importance: r.importance,
  sentiment: r.sentiment,
  sectors: safeJson(r.sectors, []),
  symbols: safeJson(r.symbols, []).map((s) => s.code).slice(0, 4),
  tags: safeJson(r.tags, []),
  url: r.url,
}));

const matched = new Set();
for (const q of QUERIES) {
  for (const d of docs) if (matches(d, q.goldTerms)) matched.add(d.id);
}
const distractors = docs.filter((d) => !matched.has(d.id)).slice(0, 90);
const corpus = docs.filter((d) => matched.has(d.id)).concat(distractors);
const corpusIds = new Set(corpus.map((d) => d.id));
const queries = QUERIES.map((q) => ({
  query: q.query,
  goldTerms: q.goldTerms,
  expected: corpus.filter((d) => matches(d, q.goldTerms)).map((d) => d.id),
})).filter((q) => q.expected.length > 0);

const fixture = {
  generatedAt: new Date().toISOString(),
  now: '2026-11-16T18:00:00+08:00',
  source: 'local finance.db snapshot',
  note: '期望文档由 goldTerms 在标题+正文中的字面命中自动标注；distractors 为未命中的最近情报。',
  docs: corpus,
  queries,
};

const file = path.join(ROOT, 'tests', 'fixtures', 'retrieval-eval.json');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(fixture, null, 1));
console.log(`语料 ${corpus.length} 篇（命中 ${matched.size} / distractor ${distractors.length}），查询 ${queries.length} 个 → ${file}`);
for (const q of queries) console.log(`  ${q.query}: ${q.expected.length} 篇期望`);
