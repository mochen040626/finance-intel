import { spawn } from 'node:child_process';
import path from 'node:path';
import { config } from '../config.js';

const SCRIPT = path.join(config.root, 'src', 'notify', 'toast.ps1');

export function toastSupported() {
  return process.platform === 'win32';
}

export function showToast(title, body, { timeoutMs = 15000 } = {}) {
  if (!toastSupported()) return Promise.resolve({ ok: false, reason: '仅 Windows 支持系统通知' });
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, String(title), String(body)], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += String(d)));
    const timer = setTimeout(() => child.kill(), timeoutMs);
    timer.unref?.();
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, reason: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? { ok: true } : { ok: false, reason: stderr.trim().slice(0, 300) || `退出码 ${code}` });
    });
  });
}
