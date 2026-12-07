import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFactConsistency } from '../src/query/fact-guard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'llm-eval.json'), 'utf8'));

let mockCalls = 0;
const mockServer = http.createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  JSON.parse(body || '{}');
  mockCalls++;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  if (mockCalls === 1) {
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                { id: 'call_1', type: 'function', function: { name: 'get_quote', arguments: '{"symbols":["600519"]}' } },
                { id: 'call_2', type: 'function', function: { name: 'record_trade', arguments: '{}' } },
              ],
            },
          },
        ],
      }),
    );
  } else {
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '贵州茅台 1453.9 元。' } }] }));
  }
});
await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
process.env.LLM_BASE_URL = `http://127.0.0.1:${mockServer.address().port}/v1`;
process.env.LLM_API_KEY = 'test';
process.env.LLM_MODEL = 'mock';
const { detectIntent } = await import('../src/query/ask.js');
const { llmChatWithTools } = await import('../src/query/llm.js');
after(() => new Promise((r) => mockServer.close(r)));

test('离线评估集：意图规则可复现，事实守卫生效', () => {
  for (const c of fixture.cases) {
    assert.equal(detectIntent(c.query), c.intent, `${c.query} 意图不一致`);
    const good = checkFactConsistency(c.good, c.structured);
    assert.equal(good.ok, true, `${c.id} good 被拒绝：${good.reason}`);
    const bad = checkFactConsistency(c.badNumber || c.badSource, c.structured);
    assert.equal(bad.ok, false, `${c.id} bad 未被拒绝`);
  }
});

test('事实守卫拒绝编造数字、URL、来源与交易指令', () => {
  const structured = {
    revenue: 7157000000,
    changePct: -0.87,
    count: 9,
    citations: [{ source: '新浪财经 7×24', url: 'https://finance.sina.com.cn/7x24/' }],
  };
  assert.equal(checkFactConsistency('营收 71.57 亿美元，跌 0.87%，共 9 条。', structured).ok, true);
  assert.equal(checkFactConsistency('营收 999 亿美元。', structured).ok, false);
  assert.equal(checkFactConsistency('详见 https://fake.example/x。', structured).ok, false);
  assert.equal(checkFactConsistency('据路透社报道，营收 71.57 亿美元。', structured).ok, false);
  assert.equal(checkFactConsistency('建议满仓买入。', structured).ok, false);
});

test('LLM 工具调用循环只执行白名单只读工具', async () => {
  const seen = [];
  const result = await llmChatWithTools([{ role: 'user', content: '测试' }], {
    tools: [{ type: 'function', function: { name: 'get_quote', parameters: { type: 'object' } } }],
    allowedTools: ['get_quote'],
    toolHandler: async (name, args) => {
      seen.push({ name, args });
      return { quotes: [{ name: '贵州茅台', price: 1453.9 }] };
    },
  });
  assert.equal(result.content, '贵州茅台 1453.9 元。');
  assert.equal(result.calls.length, 2);
  assert.equal(result.calls[0].name, 'get_quote');
  assert.equal(result.calls[0].ok, true);
  assert.equal(result.calls[1].name, 'record_trade');
  assert.equal(result.calls[1].ok, false, '写工具不应被执行');
  assert.deepEqual(seen, [{ name: 'get_quote', args: { symbols: ['600519'] } }]);
});
