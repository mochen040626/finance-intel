// 独立提醒检查：不需要 HTTP 服务，直接读 SQLite 并拉行情。
// 用法：node scripts/alerts-tick.js [--quiet] [--notify]
// 调度器在服务内约 60 秒检查；本脚本供 Windows 计划任务在服务关闭时兜底。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { alertLabel, checkAlerts } from '../src/analysis/alerts.js';
import { getSetting, setSetting } from '../src/db.js';
import { config } from '../src/config.js';
import { showToast, toastSupported } from '../src/notify/toast.js';
import { toBeijing } from '../src/utils.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const quiet = args.has('--quiet') || args.has('-q');
const notify = args.has('--notify') || args.has('--toast');

function appendLog(line) {
  try {
    const file = path.join(config.dataDir, 'alerts-tick.log');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${toBeijing()} ${line}\n`, 'utf8');
  } catch {
    // 日志失败不影响提醒检查
  }
}

const started = Date.now();
try {
  const res = await checkAlerts();
  const previous = getSetting('alertsTick', null);
  const triggered = (res.triggered || []).map((t) => ({
    id: t.id,
    code: t.code,
    name: t.name,
    type: t.type,
    threshold: t.threshold,
    value: t.triggeredValue ?? t.price,
    at: t.triggeredAt,
  }));
  setSetting('alertsTick', {
    at: res.at,
    checked: res.checked,
    triggered,
    notifyRequested: notify,
    durationMs: Date.now() - started,
    source: 'alerts-tick',
    previousAt: previous?.at || null,
  });
  if (triggered.length) {
    appendLog(`triggered=${triggered.length} checked=${res.checked} ${triggered.map((t) => `${t.code} ${t.type} ${t.threshold}`).join(';')}`);
    if (notify) {
      const lines = res.triggered.slice(0, 3).map((t) => {
        const text = `${t.name || t.code} ${alertLabel(t)}，当前 ${t.triggeredValue ?? t.price}`;
        return text;
      });
      const extra = res.triggered.length > 3 ? ` 另有 ${res.triggered.length - 3} 条` : '';
      const toast = await showToast('理财提醒', `${lines.join('；')}${extra}`);
      if (!toast.ok && !quiet) console.error(`[alerts-tick] 系统通知失败：${toast.reason}`);
    }
  }
  if (!quiet) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          at: res.at,
          checked: res.checked,
          triggered: triggered.length,
          notify: notify ? (toastSupported() ? 'attempted' : 'unsupported') : false,
          durationMs: Date.now() - started,
        },
        null,
        2,
      ),
    );
  }
} catch (err) {
  appendLog(`error=${err.message}`);
  if (!quiet) console.error(JSON.stringify({ ok: false, error: err.message, at: toBeijing() }));
  process.exitCode = 1;
}
