import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const SCRIPT = path.join(config.root, 'src', 'intel', 'pdf-ocr.ps1');
export const PDF_OCR_MAX_BYTES = 25 * 1024 * 1024;

export function pdfOcrSupported() {
  return process.platform === 'win32' && fs.existsSync(SCRIPT);
}

function runPowershell(args, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...args],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderr = '';
    let timedOut = false;
    child.stderr.on('data', (d) => {
      stderr += String(d);
      if (stderr.length > 2000) stderr = stderr.slice(-2000);
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    timer.unref?.();
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: `PowerShell 启动失败：${err.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && !timedOut, error: timedOut ? `PDF OCR 超时（${Math.round(timeoutMs / 1000)} 秒）` : stderr.trim().slice(0, 500) });
    });
  });
}

/**
 * Windows WinRT OCR 兜底。返回文本并明确标注近似识别，不据此抽取结构化财务数字。
 */
export async function ocrPdfBuffer(buffer, { pages = 8, width = 1800, timeoutMs = 180000 } = {}) {
  if (!pdfOcrSupported()) {
    return { available: false, reason: '当前平台不支持 Windows OCR，港交所 PDF 仅保留原文链接与标题分类' };
  }
  if (!buffer?.length) return { available: false, reason: 'PDF 内容为空' };
  if (buffer.length > PDF_OCR_MAX_BYTES) {
    return { available: false, reason: `PDF 超过 ${Math.round(PDF_OCR_MAX_BYTES / 1024 / 1024)}MB，已跳过` };
  }
  const dir = path.join(config.dataDir, 'tmp');
  fs.mkdirSync(dir, { recursive: true });
  const base = `pdf-ocr-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const pdfPath = path.join(dir, `${base}.pdf`);
  const outPath = path.join(dir, `${base}.json`);
  try {
    fs.writeFileSync(pdfPath, buffer);
    const run = await runPowershell([pdfPath, String(Math.max(1, Math.min(40, Number(pages) || 8))), outPath, String(width)], timeoutMs);
    if (!fs.existsSync(outPath)) {
      return { available: false, reason: run.error || 'PDF OCR 未返回结果' };
    }
    const payload = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    if (!payload.ok) {
      return { available: false, reason: `PDF OCR 不可用：${payload.error || '未知错误'}${payload.languages ? `（可用语言：${payload.languages.join('、')}）` : ''}` };
    }
    const text = (payload.items || [])
      .filter((p) => p.text)
      .map((p) => p.text)
      .join('\n');
    if (!text.trim()) {
      return { available: false, reason: 'PDF OCR 未识别到文字（可能是纯图片或分辨率过低）' };
    }
    return {
      available: true,
      text,
      pages: payload.pages,
      read: payload.read,
      errors: payload.errors || 0,
      language: payload.ocr,
      source: 'windows-ocr',
    };
  } catch (err) {
    return { available: false, reason: `PDF OCR 失败：${err.message}` };
  } finally {
    for (const p of [pdfPath, outPath]) {
      try { fs.rmSync(p, { force: true }); } catch {}
    }
  }
}
