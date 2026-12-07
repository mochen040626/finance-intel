#!/usr/bin/env node
// 离线检索评估：真实情报快照上对比 BM25 基线与同义词/板块/时间混合重排。
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/config.js';
import { bm25Rank, bm25RankEnhanced } from '../src/intel/evidence.js';

const file = process.env.EVAL_FILE || path.join(ROOT, 'tests', 'fixtures', 'retrieval-eval.json');
const fixture = JSON.parse(fs.readFileSync(file, 'utf8'));
const docs = fixture.docs;
const now = Date.parse(fixture.now);

function metrics(ranked, expectedIds, k = 10) {
  const expected = new Set(expectedIds);
  const top = ranked.slice(0, k);
  const hits = top.filter((r) => expected.has(r.id)).length;
  const recall = expected.size ? hits / expected.size : 0;
  const precision = top.length ? hits / top.length : 0;
  let rr = 0;
  for (let i = 0; i < top.length; i++) {
    if (expected.has(top[i].id)) {
      rr = 1 / (i + 1);
      break;
    }
  }
  let dcg = 0;
  for (let i = 0; i < top.length; i++) if (expected.has(top[i].id)) dcg += 1 / Math.log2(i + 2);
  let idcg = 0;
  for (let i = 0; i < Math.min(k, expected.size); i++) idcg += 1 / Math.log2(i + 2);
  return { recall, precision, mrr: rr, ndcg: idcg ? dcg / idcg : 0 };
}

const rows = [];
for (const q of fixture.queries) {
  const base = bm25Rank(docs, q.query, 10);
  const enhanced = bm25RankEnhanced(docs, q.query, 10, { now });
  const b = metrics(base, q.expected);
  const e = metrics(enhanced, q.expected);
  rows.push({ query: q.query, expected: q.expected.length, base: b, enhanced: e, expanded: enhanced[0]?.ranking?.expandedTerms || [] });
}

const avg = (key, side) => rows.reduce((a, r) => a + r[side][key], 0) / rows.length;
const pct = (v) => `${(v * 100).toFixed(1)}%`;
console.log(`离线检索评估：${docs.length} 篇真实情报，${rows.length} 个查询，now=${fixture.now}\n`);
console.log('查询'.padEnd(10), '期望', '基线R@10', '增强R@10', '基线MRR', '增强MRR', '增强nDCG', '扩展词');
for (const r of rows) {
  console.log(
    r.query.padEnd(10),
    String(r.expected).padStart(4),
    pct(r.base.recall).padStart(8),
    pct(r.enhanced.recall).padStart(8),
    r.base.mrr.toFixed(3).padStart(7),
    r.enhanced.mrr.toFixed(3).padStart(7),
    r.enhanced.ndcg.toFixed(3).padStart(8),
    (r.expanded || []).slice(0, 5).join(','),
  );
}
console.log(
  '\n平均'.padEnd(10),
  ''.padStart(4),
  pct(avg('recall', 'base')).padStart(8),
  pct(avg('recall', 'enhanced')).padStart(8),
  avg('mrr', 'base').toFixed(3).padStart(7),
  avg('mrr', 'enhanced').toFixed(3).padStart(7),
  avg('ndcg', 'enhanced').toFixed(3).padStart(8),
);
console.log(`\n结论：Recall@10 ${pct(avg('recall', 'base'))} → ${pct(avg('recall', 'enhanced'))}；MRR ${avg('mrr', 'base').toFixed(3)} → ${avg('mrr', 'enhanced').toFixed(3)}。`);
const regressed = avg('recall', 'enhanced') < avg('recall', 'base') - 0.02 || avg('mrr', 'enhanced') < avg('mrr', 'base') - 0.02;
if (regressed) {
  console.error('增强重排相对基线退化超过 2 个百分点，请检查扩展词或权重。');
  process.exit(1);
}
