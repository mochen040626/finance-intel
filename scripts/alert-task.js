// 可选：把 alerts-tick.js 注册为 Windows 计划任务（每 5 分钟，隐藏窗口）。
// 用法：node scripts/alert-task.js status|install|remove
// install/remove 会改动当前用户的计划任务；未显式执行时不会做任何系统改动。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TASK_NAME = 'finance-intel-alerts';
const ACTION = String(process.argv[2] || 'status').toLowerCase();
const VBS = path.join(config.dataDir, 'alerts-tick.vbs');
const XML = path.join(config.dataDir, 'tmp', 'alerts-task.xml');

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function localStamp(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

function buildVbs() {
  const cmd = `"${process.execPath}" "${path.join(ROOT, 'scripts', 'alerts-tick.js')}" --quiet --notify`;
  const literal = `"${cmd.replace(/"/g, '""')}"`;
  return ['Set sh = CreateObject("WScript.Shell")', `sh.Run ${literal}, 0, False`, ''].join('\r\n');
}

function buildXml() {
  const start = localStamp(new Date(Date.now() + 2 * 60000));
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>finance-intel 提醒检查（服务关闭时兜底，每 5 分钟）</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>${start}</StartBoundary>
      <Enabled>true</Enabled>
      <Repetition>
        <Interval>PT5M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <ScheduleByDay>
        <DaysInterval>1</DaysInterval>
      </ScheduleByDay>
    </CalendarTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable>
    <ExecutionTimeLimit>PT10M</ExecutionTimeLimit>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>wscript.exe</Command>
      <Arguments>"${xmlEscape(VBS)}"</Arguments>
      <WorkingDirectory>${xmlEscape(ROOT)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

function queryTask() {
  return execFileSync('schtasks.exe', ['/Query', '/TN', TASK_NAME, '/FO', 'LIST'], { encoding: 'utf8', windowsHide: true });
}

function install() {
  if (process.platform !== 'win32') throw new Error('计划任务安装仅支持 Windows');
  fs.mkdirSync(path.dirname(XML), { recursive: true });
  fs.writeFileSync(VBS, buildVbs(), 'utf8');
  const xml = buildXml();
  fs.writeFileSync(XML, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]));
  execFileSync('schtasks.exe', ['/Create', '/TN', TASK_NAME, '/XML', XML, '/F'], { encoding: 'utf8', windowsHide: true });
  console.log(`已注册计划任务 ${TASK_NAME}（每 5 分钟，隐藏窗口）`);
  console.log(`包装脚本：${VBS}`);
  console.log('说明：仅在当前用户登录时运行；提醒触发会写入本地库，--notify 会尝试系统通知。');
}

function remove() {
  if (process.platform !== 'win32') throw new Error('计划任务删除仅支持 Windows');
  execFileSync('schtasks.exe', ['/Delete', '/TN', TASK_NAME, '/F'], { encoding: 'utf8', windowsHide: true });
  for (const file of [VBS, XML]) {
    try { fs.rmSync(file, { force: true }); } catch {}
  }
  console.log(`已删除计划任务 ${TASK_NAME}`);
}

try {
  if (process.platform !== 'win32') {
    console.log(`SKIP  当前平台 ${process.platform} 不支持 Windows 计划任务`);
    process.exit(0);
  }
  if (ACTION === 'install') install();
  else if (ACTION === 'remove' || ACTION === 'uninstall') remove();
  else if (ACTION === 'status') {
    try {
      console.log(queryTask());
    } catch {
      console.log(`计划任务 ${TASK_NAME} 未安装。运行 npm run alerts:task -- install 可注册（到期每 5 分钟检查，需当前用户登录）。`);
    }
  } else {
    console.error('用法：node scripts/alert-task.js status|install|remove');
    process.exitCode = 2;
  }
} catch (err) {
  console.error(`FAIL  ${err.stderr?.toString().trim() || err.message}`);
  process.exitCode = 1;
}
