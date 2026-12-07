import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT } from './config.js';
import { handleApi } from './api/routes.js';
import { seedWatchlistIfEmpty } from './db.js';
import { startScheduler } from './ingest/scheduler.js';
import { bootstrap } from './ingest/collector.js';
import { retagIntel } from './intel/retag.js';

const PUBLIC = path.join(ROOT, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(PUBLIC, `.${rel}`);
  if (!file.startsWith(PUBLIC)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      if (rel !== '/index.html') return serveStatic(res, '/index.html');
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('前端文件缺失');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  res.on('finish', () => {
    if (url.pathname.startsWith('/api/')) {
      const ms = Date.now() - started;
      if (ms > 1500) console.log(`[slow] ${req.method} ${url.pathname} ${ms}ms`);
    }
  });
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return serveStatic(res, url.pathname);
  } catch (err) {
    console.error('[server]', err);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: err.message }));
  }
});

seedWatchlistIfEmpty();
try {
  const retag = retagIntel();
  if (!retag.skipped) console.log(`[boot] 历史情报已重标 ${retag.updated} 条（tagger ${retag.version}）`);
} catch (err) {
  console.error('[boot] 历史情报重标失败', err.message);
}
startScheduler();

server.listen(config.port, config.host, () => {
  console.log(`\n理财情报助手已启动：http://${config.host}:${config.port}`);
  console.log(`数据目录：${config.dataDir}`);
  console.log(`LLM：${config.llm.apiKey ? `已配置 ${config.llm.model}` : '未配置（使用内置规则分析）'}`);
  if (config.bootRefresh) {
    setTimeout(async () => {
      console.log('[boot] 开始初始化：证券主数据 → 情报采集 → 市场快照');
      try {
        const r = await bootstrap();
        console.log(`[boot] 完成：证券 ${r.securities?.count ?? r.securities?.error}，情报新增 ${r.intel?.inserted ?? 0} 条，市场 ${r.market?.ok ? '正常' : r.market?.error}`);
      } catch (err) {
        console.error('[boot] 初始化失败', err.message);
      }
    }, 200);
  }
});

function shutdown(signal) {
  console.log(`\n收到 ${signal}，正在关闭...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
