// 真实 PDF OCR 冒烟：不写数据库，只验证 Windows OCR 路径。
// 用法：node scripts/pdf-smoke.js [本地PDF路径或HTTPS链接] [页数]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchBuffer } from '../src/http.js';
import { ocrPdfBuffer, pdfOcrSupported } from '../src/intel/pdf-ocr.js';
import { parseHkexPdfText } from '../src/intel/filing-parse.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2] || 'https://www1.hkexnews.hk/listedco/listconews/sehk/2026/1116/2026111600947_c.pdf';
const pages = Math.max(1, Math.min(20, Number(process.argv[3]) || 2));

if (!pdfOcrSupported()) {
  console.log('SKIP  当前平台不支持 Windows OCR');
  process.exit(0);
}

const buffer = /^https?:/i.test(target)
  ? await fetchBuffer(target, { extraHeaders: { Referer: 'https://www1.hkexnews.hk/' }, timeout: 60000, retries: 1 })
  : fs.readFileSync(path.resolve(ROOT, target));

console.log(`PDF：${target}\n大小：${buffer.length} 字节，读取前 ${pages} 页`);

const t0 = Date.now();
const ocr = await ocrPdfBuffer(buffer, { pages, timeoutMs: 180000 });
const ms = Date.now() - t0;
if (!ocr.available) {
  console.error(`FAIL  ${ocr.reason}`);
  process.exit(1);
}
const parsed = parseHkexPdfText(ocr.text, {
  title: process.env.PDF_TITLE || '业绩公告测试：截至二零二六年九月三十日止三個月業績',
  fileLink: target,
  ocr,
});
console.log(`PASS  耗时 ${ms}ms，OCR ${ocr.language}，页 ${ocr.read}/${ocr.pages}，错误 ${ocr.errors}`);
console.log(`分类：${parsed.category}，报告期：${parsed.period?.endDate || '—'}，文本 ${parsed.textLength} 字符`);
console.log(`摘要：${parsed.excerpt.slice(0, 220)}`);
