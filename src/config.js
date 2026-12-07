import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1];
    let val = m[2];
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

loadEnv(path.join(ROOT, '.env'));

function num(name, def) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== '' ? v : def;
}

export const config = {
  root: ROOT,
  version: '0.7.0',
  host: process.env.HOST || '127.0.0.1',
  port: num('PORT', 8787),
  dataDir: process.env.DATA_DIR || path.join(ROOT, 'data'),
  llm: {
    baseUrl: (process.env.LLM_BASE_URL || process.env.OPENAI_BASE_URL || '').replace(/\/+$/, ''),
    apiKey: process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || '',
    model: process.env.LLM_MODEL || '',
    temperature: num('LLM_TEMPERATURE', 0.3),
  },
  push: {
    publicKey: process.env.VAPID_PUBLIC_KEY || '',
    privateKey: process.env.VAPID_PRIVATE_KEY || '',
    subject: process.env.VAPID_SUBJECT || 'mailto:finance-intel@localhost',
    ttl: num('PUSH_TTL_SEC', 86400),
  },
  mcp: {
    writeEnabled: ['1', 'true', 'yes', 'on'].includes(String(process.env.MCP_WRITE || '').toLowerCase()),
    allowTools: String(process.env.MCP_TOOLS_ALLOW || '').split(',').map((s) => s.trim()).filter(Boolean),
    denyTools: String(process.env.MCP_TOOLS_DENY || '').split(',').map((s) => s.trim()).filter(Boolean),
    clientPermissions: (() => {
      try {
        const parsed = JSON.parse(process.env.MCP_CLIENT_PERMISSIONS || 'null');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    })(),
  },
  filings: {
    pdfOcrPages: num('FILING_PDF_OCR_PAGES', 8),
    pdfOcrTimeoutSec: num('FILING_PDF_OCR_TIMEOUT_SEC', 180),
  },
  intervals: {
    intelMin: num('INTEL_INTERVAL_MIN', 15),
    marketMin: num('MARKET_INTERVAL_MIN', 10),
  },
  briefTime: process.env.BRIEF_TIME || '08:35',
  bootRefresh: process.env.BOOT_REFRESH !== '0',
  ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
};

export const llmEnabled = Boolean(config.llm.baseUrl && config.llm.apiKey && config.llm.model);
