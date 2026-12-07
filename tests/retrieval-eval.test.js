import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bm25Rank, bm25RankEnhanced } from '../src/intel/evidence.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'retrieval-eval.json'), 'utf8'));
const now = Date.parse(fixture.now);

function metrics(ranked, expectedIds, k = 10) {
  const expected = new Set(expectedIds);
  const top = ranked.slice(0, k);
  const hits = top.filter((r) => expected.has(r.id)).length;
  let rr = 0;
  for (let i = 0; i < top.length; i++) {
    if (expected.has(top[i].id)) {
      rr = 1 / (i + 1);
      break;
    }
  }
  return { recall: expected.size ? hits / expected.size : 0, mrr: rr };
}

test('真实快照评估集：增强重排召回不低于基线', () => {
  assert.ok(fixture.docs.length >= 200, '评估语料不足');
  assert.ok(fixture.queries.length >= 10, '评估查询不足');
  let baseRecall = 0;
  let enhRecall = 0;
  let baseMrr = 0;
  let enhMrr = 0;
  for (const q of fixture.queries) {
    const b = metrics(bm25Rank(fixture.docs, q.query, 10), q.expected);
    const e = metrics(bm25RankEnhanced(fixture.docs, q.query, 10, { now }), q.expected);
    baseRecall += b.recall;
    enhRecall += e.recall;
    baseMrr += b.mrr;
    enhMrr += e.mrr;
  }
  const n = fixture.queries.length;
  baseRecall /= n;
  enhRecall /= n;
  baseMrr /= n;
  enhMrr /= n;
  assert.ok(enhRecall >= baseRecall - 0.02, `Recall@10 退化：${baseRecall.toFixed(3)} → ${enhRecall.toFixed(3)}`);
  assert.ok(enhMrr >= baseMrr - 0.02, `MRR 退化：${baseMrr.toFixed(3)} → ${enhMrr.toFixed(3)}`);
  assert.ok(enhRecall >= 0.6, `增强召回过低：${enhRecall.toFixed(3)}`);
});
