#!/usr/bin/env node
// 港美股公告同步：强制采集 127 家实体的 SEC/港交所公告，并按优先级解析一批全文。
// 用法：
//   node scripts/filings-sync.js                 # 采集 + 解析 6 篇
//   node scripts/filings-sync.js --parse=12      # 采集 + 解析 12 篇
//   node scripts/filings-sync.js --no-collect --parse=6
//   node scripts/filings-sync.js --symbol=105.SMCI --parse=5 --no-collect
import { collectIntel } from '../src/ingest/collector.js';
import { filingHealth, parseFilingsForSymbol, parsePendingFilings } from '../src/intel/filings-store.js';

const args = process.argv.slice(2);
const valueOf = (name, def = null) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
};
const noCollect = args.includes('--no-collect');
const force = args.includes('--force');
const parseLimit = Math.max(0, Math.min(50, Number(valueOf('parse', '6')) || 0));
const symbol = valueOf('symbol', null);

console.log('公告解析状态（开始前）：', filingHealth());

if (!noCollect) {
  const started = Date.now();
  const result = await collectIntel({ reason: 'filings-sync', forceFilings: true });
  console.log(
    `公告采集：${result.ok ? '成功' : '失败'}，抓取 ${result.fetched ?? 0} 条，入库 ${result.inserted ?? 0} 条，耗时 ${Math.round((Date.now() - started) / 1000)}s`,
  );
  if (result.filings) console.log('覆盖统计：', result.filings);
  if (result.errors?.length) console.log('降级/错误：', result.errors.slice(0, 12));
  if (!result.ok) process.exitCode = 1;
}

if (parseLimit > 0) {
  const result = symbol
    ? await parseFilingsForSymbol(symbol, { limit: parseLimit, force })
    : await parsePendingFilings({ limit: parseLimit });
  console.log('公告解析：', JSON.stringify(result, null, 1));
}

console.log('公告解析状态（结束后）：', filingHealth());