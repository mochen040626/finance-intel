import test from 'node:test';
import assert from 'node:assert/strict';
import { buildToolPolicy, isToolAllowed } from '../src/mcp-policy.js';

const TOOLS = ['get_quote', 'search_intel', 'get_portfolio', 'record_trade'];

test('MCP 权限：默认允许全部工具', () => {
  const p = buildToolPolicy({ toolNames: TOOLS });
  assert.equal(p.allowed.size, 4);
  assert.equal(p.restricted, false);
  assert.equal(isToolAllowed(p, 'record_trade'), true);
});

test('MCP 权限：allow 列表与 deny 列表生效', () => {
  const p = buildToolPolicy({ toolNames: TOOLS, allow: ['get_quote', 'search_intel'], deny: ['search_intel'] });
  assert.deepEqual([...p.allowed], ['get_quote']);
  assert.equal(isToolAllowed(p, 'get_portfolio'), false);
});

test('MCP 权限：按客户端取交集，未配置客户端沿用全局', () => {
  const p = buildToolPolicy({
    toolNames: TOOLS,
    deny: ['record_trade'],
    clientPermissions: { cursor: ['get_quote'], '*': ['get_quote', 'search_intel'] },
    clientName: 'cursor',
  });
  assert.deepEqual([...p.allowed], ['get_quote']);
  const other = buildToolPolicy({
    toolNames: TOOLS,
    deny: ['record_trade'],
    clientPermissions: { cursor: ['get_quote'], '*': ['get_quote', 'search_intel'] },
    clientName: 'claude',
  });
  assert.deepEqual([...other.allowed], ['get_quote', 'search_intel']);
  const unlisted = buildToolPolicy({ toolNames: TOOLS, clientName: 'other' });
  assert.equal(unlisted.allowed.size, 4);
});

test('MCP 权限：未知工具名被记录', () => {
  const p = buildToolPolicy({ toolNames: TOOLS, allow: ['get_quote', 'no_such_tool'] });
  assert.deepEqual(p.unknownToolNames, ['no_such_tool']);
  assert.deepEqual([...p.allowed], ['get_quote']);
});
