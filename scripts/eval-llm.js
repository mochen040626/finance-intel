#!/usr/bin/env node
// LLM 离线评估：规则意图可复现性 + 事实守卫（数字/URL/来源/交易建议）。
// 未配置 LLM_API_KEY 时跳过真实模型，只跑离线集；配置后可加真实模型一致性检查。
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/config.js';
import { detectIntent } from '../src/query/ask.js';
import { checkFactConsistency } from '../src/query/fact-guard.js';
import { llmStatus } from '../src/query/llm.js';

const file = process.env.EVAL_FILE || path.join(ROOT, 'tests', 'fixtures', 'llm-eval.json');
const fixture = JSON.parse(fs.readFileSync(file, 'utf8'));
let failed = 0;
const results = [];

for (const c of fixture.cases) {
  const intent = detectIntent(c.query);
  const intentOk = intent === c.intent;
  const good = checkFactConsistency(c.good, c.structured);
  const badText = c.badNumber || c.badSource;
  const bad = checkFactConsistency(badText, c.structured);
  const ok = intentOk && good.ok && !bad.ok;
  if (!ok) failed++;
  results.push({ id: c.id, intent, intentOk, good: good.ok, badRejected: !bad.ok, badReason: bad.reason });
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${c.id.padEnd(8)} intent=${intent}${intentOk ? '' : '（期望 ' + c.intent + '）'} good=${good.ok ? '通过' : '拒绝'} bad=${bad.ok ? '未拒绝' : '拒绝'}`,
  );
  if (!good.ok) console.log('  good 被拒绝：', good.reason);
  if (bad.ok) console.log('  bad 未被拒绝：', badText);
}

const status = llmStatus();
if (!status.enabled) {
  console.log('\n跳过真实模型联调：未配置 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL。');
} else {
  console.log(`\n检测到 LLM：${status.model}，开始真实模型一致性检查（只读问答，不写账本）...`);
  const { ask } = await import('../src/query/ask.js');
  for (const c of fixture.cases) {
    try {
      const r = await ask(c.query, { useLLM: true });
      const guard = r.commentaryGuard || 'not-run';
      const ok = guard !== 'rejected';
      if (!ok) failed++;
      console.log(`${ok ? 'PASS' : 'FAIL'} llm:${c.id} guard=${guard}${r.commentaryGuardReason ? ` ${r.commentaryGuardReason}` : ''} tools=${(r.commentaryTools || []).join(',') || '-'}`);
    } catch (err) {
      failed++;
      console.log(`FAIL llm:${c.id} ${err.message}`);
    }
  }
}

console.log(`\n结果：${results.filter((r) => r.intentOk && r.good && r.badRejected).length}/${results.length} 离线用例通过`);
process.exit(failed ? 1 : 0);
