import { db } from '../db.js';
import { config } from '../config.js';
import { fetchBuffer, fetchText } from '../http.js';
import { sleep, safeJson, toBeijing } from '../utils.js';
import { SEC_UA } from '../sources/sec.js';
import { extractXbrlForFiling } from '../sources/sec-xbrl.js';
import { ocrPdfBuffer, pdfOcrSupported, PDF_OCR_MAX_BYTES } from './pdf-ocr.js';
import {
  FILING_PARSER_VERSION,
  parseHkexDocument,
  parseHkexPdfText,
  parseSecFilingText,
  summarizeParsedForIntel,
} from './filing-parse.js';

const SOURCES = ['SEC EDGAR', '港交所披露易'];
const SEC_FINANCIAL_FORMS = /10-K|10-Q|20-F|40-F|6-K|8-K/i;

function mapDoc(r) {
  return {
    intelId: r.intel_id,
    source: r.source,
    form: r.form,
    url: r.url,
    status: r.status,
    parserVersion: r.parser_version,
    fetchedAt: r.fetched_at,
    error: r.error || null,
    parsed: safeJson(r.json, null),
  };
}

export function getFilingDoc(intelId) {
  const row = db.prepare('SELECT * FROM filing_docs WHERE intel_id = ?').get(String(intelId));
  return row ? mapDoc(row) : null;
}

export function listParsedFilings(symbol, limit = 20) {
  const rows = db
    .prepare(
      `SELECT d.*, i.title, i.published_at, i.symbols, i.source AS intel_source
       FROM filing_docs d JOIN intel i ON i.id = d.intel_id
       WHERE i.symbols LIKE ?
       ORDER BY i.published_at DESC LIMIT ?`,
    )
    .all(`%"code":"${String(symbol)}"%`, Math.max(1, Math.min(100, Number(limit) || 20)));
  return rows.map((r) => ({
    ...mapDoc(r),
    title: r.title,
    publishedAt: r.published_at,
    symbols: safeJson(r.symbols, []),
    summary: r.json ? summarizeParsedForIntel(safeJson(r.json, null)) : r.error || '',
  }));
}

function saveDoc({ intelId, source, form, url, status, parsed = null, error = null }) {
  db.prepare(
    `INSERT INTO filing_docs(intel_id, source, form, url, status, parser_version, fetched_at, json, error)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(intel_id) DO UPDATE SET
       source = excluded.source,
       form = excluded.form,
       url = excluded.url,
       status = excluded.status,
       parser_version = excluded.parser_version,
       fetched_at = excluded.fetched_at,
       json = excluded.json,
       error = excluded.error`,
  ).run(
    String(intelId),
    source || '',
    form || '',
    url || '',
    status,
    FILING_PARSER_VERSION,
    toBeijing(),
    parsed ? JSON.stringify(parsed) : null,
    error ? String(error).slice(0, 500) : null,
  );
  return getFilingDoc(intelId);
}

function formOf(row) {
  const extra = safeJson(row.extra, {});
  return String(extra.form || (row.source === '港交所披露易' ? 'HKEX' : ''));
}

export async function parseIntelFiling(row, { force = false } = {}) {
  const existing = getFilingDoc(row.id);
  if (existing && !force && existing.status !== 'error') return existing;
  const form = formOf(row);
  const url = String(row.url || '');
  const extra = safeJson(row.extra, {});
  if (!url) {
    return saveDoc({ intelId: row.id, source: row.source, form, url, status: 'error', error: '公告缺少原文链接' });
  }
  try {
    if (row.source === 'SEC EDGAR') {
      const html = await fetchText(url, {
        extraHeaders: { 'User-Agent': SEC_UA, Accept: 'text/html,application/xhtml+xml' },
        timeout: 35000,
        retries: 0,
      });
      if (html.length > 12 * 1024 * 1024) throw new Error('公告正文超过 12MB，已跳过');
      const parsed = parseSecFilingText(html, { form, title: row.title });
      return saveDoc({ intelId: row.id, source: row.source, form, url, status: 'parsed', parsed });
    }
    if (row.source === '港交所披露易') {
      if (/\.pdf(?:$|\?)/i.test(url)) {
        const buffer = await fetchBuffer(url, {
          extraHeaders: { 'User-Agent': config.ua, Referer: 'https://www1.hkexnews.hk/' },
          timeout: 60000,
          retries: 1,
        });
        if (buffer.length > PDF_OCR_MAX_BYTES) {
          const parsed = parseHkexDocument({ title: row.title, fileLink: url, contentType: 'application/pdf' });
          parsed.reason = `PDF 超过 ${Math.round(PDF_OCR_MAX_BYTES / 1024 / 1024)}MB，未做文本抽取`;
          return saveDoc({ intelId: row.id, source: row.source, form, url, status: 'unsupported', parsed });
        }
        if (!pdfOcrSupported()) {
          const parsed = parseHkexDocument({ title: row.title, fileLink: url, contentType: 'application/pdf' });
          parsed.reason = '当前平台不支持 Windows OCR，港交所 PDF 仅保留原文链接与标题分类';
          return saveDoc({ intelId: row.id, source: row.source, form, url, status: 'unsupported', parsed });
        }
        const ocr = await ocrPdfBuffer(buffer, {
          pages: config.filings.pdfOcrPages,
          timeoutMs: Math.max(30, config.filings.pdfOcrTimeoutSec) * 1000,
        });
        if (!ocr.available) {
          const parsed = parseHkexDocument({ title: row.title, fileLink: url, contentType: 'application/pdf' });
          parsed.reason = ocr.reason;
          return saveDoc({ intelId: row.id, source: row.source, form, url, status: 'unsupported', parsed });
        }
        const parsed = parseHkexPdfText(ocr.text, {
          title: row.title,
          fileLink: url,
          ocr: { language: ocr.language, pages: ocr.pages, read: ocr.read, errors: ocr.errors },
        });
        return saveDoc({ intelId: row.id, source: row.source, form, url, status: 'parsed', parsed });
      }
      const html = await fetchText(url, {
        extraHeaders: { 'User-Agent': config.ua, Referer: 'https://www1.hkexnews.hk/' },
        timeout: 45000,
        retries: 1,
      });
      const parsed = parseHkexDocument({ html, title: row.title, fileLink: url });
      return saveDoc({
        intelId: row.id,
        source: row.source,
        form,
        url,
        status: parsed.available ? 'parsed' : 'unsupported',
        parsed,
      });
    }
    return saveDoc({ intelId: row.id, source: row.source, form, url, status: 'unsupported', error: '该来源不支持全文解析' });
  } catch (err) {
    if (row.source === 'SEC EDGAR' && /^(10-K|10-Q|20-F|40-F)/i.test(form) && extra.cik && extra.accessionNumber) {
      try {
        const parsed = await extractXbrlForFiling({
          cik: extra.cik,
          accession: extra.accessionNumber,
          form,
          title: row.title,
        });
        if (parsed.available) {
          return saveDoc({ intelId: row.id, source: row.source, form, url, status: 'parsed', parsed });
        }
      } catch {
        // XBRL 也失败时保留原始错误
      }
    }
    if (existing?.status === 'parsed') {
      console.error(`[filing] 强制重解析失败，保留旧解析 ${row.id}: ${err.message}`);
      return existing;
    }
    return saveDoc({ intelId: row.id, source: row.source, form, url, status: 'error', error: err.message });
  }
}

export async function parsePendingFilings({ limit = 3, force = false } = {}) {
  const rows = db
    .prepare(
      `SELECT i.id, i.source, i.url, i.title, i.published_at, i.extra
       FROM intel i LEFT JOIN filing_docs d ON d.intel_id = i.id
       WHERE d.intel_id IS NULL AND i.kind = 'announcement'
         AND i.source IN ('SEC EDGAR', '港交所披露易')
       ORDER BY CASE WHEN i.extra LIKE '%10-K%' OR i.extra LIKE '%10-Q%' OR i.extra LIKE '%20-F%' THEN 0 ELSE 1 END,
                i.published_at DESC
       LIMIT ?`,
    )
    .all(Math.max(1, Math.min(50, Number(limit) || 3)));
  const stats = { checked: 0, parsed: 0, unsupported: 0, errors: 0, items: [] };
  for (const row of rows) {
    const doc = await parseIntelFiling(row, { force });
    stats.checked++;
    if (doc.status === 'parsed') stats.parsed++;
    else if (doc.status === 'unsupported') stats.unsupported++;
    else stats.errors++;
    stats.items.push({ id: row.id, source: row.source, status: doc.status, url: row.url });
    await sleep(row.source === 'SEC EDGAR' ? 120 : 200);
  }
  return stats;
}

export async function parseFilingsForSymbol(symbol, { limit = 10, force = false } = {}) {
  const rows = db
    .prepare(
      `SELECT i.id, i.source, i.url, i.title, i.published_at, i.extra
       FROM intel i LEFT JOIN filing_docs d ON d.intel_id = i.id
       WHERE i.kind = 'announcement' AND i.source IN ('SEC EDGAR', '港交所披露易')
         AND i.symbols LIKE ?
         AND (? = 1 OR d.intel_id IS NULL OR d.status = 'error')
       ORDER BY CASE WHEN i.extra LIKE '%10-Q%' OR i.extra LIKE '%10-K%' OR i.extra LIKE '%20-F%' THEN 0 ELSE 1 END,
                i.published_at DESC LIMIT ?`,
    )
    .all(`%"code":"${String(symbol)}"%`, force ? 1 : 0, Math.max(1, Math.min(50, Number(limit) || 10)));
  const stats = { symbol, checked: 0, parsed: 0, unsupported: 0, errors: 0, items: [] };
  for (const row of rows) {
    const doc = await parseIntelFiling(row, { force });
    stats.checked++;
    if (doc.status === 'parsed') stats.parsed++;
    else if (doc.status === 'unsupported') stats.unsupported++;
    else stats.errors++;
    stats.items.push({ id: row.id, status: doc.status, summary: doc.parsed ? summarizeParsedForIntel(doc.parsed) : doc.error });
    await sleep(row.source === 'SEC EDGAR' ? 120 : 200);
  }
  return stats;
}

export function filingHealth() {
  const rows = db.prepare('SELECT status, COUNT(*) AS c FROM filing_docs GROUP BY status').all();
  const counts = Object.fromEntries(rows.map((r) => [r.status, r.c]));
  const pending = db
    .prepare(
      `SELECT COUNT(*) AS c FROM intel i LEFT JOIN filing_docs d ON d.intel_id = i.id
       WHERE d.intel_id IS NULL AND i.kind = 'announcement' AND i.source IN ('SEC EDGAR', '港交所披露易')`,
    )
    .get().c;
  return {
    parserVersion: FILING_PARSER_VERSION,
    parsed: counts.parsed || 0,
    unsupported: counts.unsupported || 0,
    errors: counts.error || 0,
    pending,
    sources: SOURCES,
    financialForms: SEC_FINANCIAL_FORMS.source,
    pdfOcr: { supported: pdfOcrSupported(), pages: config.filings.pdfOcrPages, engine: 'windows-media-ocr' },
  };
}
