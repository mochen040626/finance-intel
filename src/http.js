import { config } from './config.js';
import { sleep } from './utils.js';

class HttpError extends Error {
  constructor(message, status, url, body) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
    this.body = body;
  }
}

function headers(extra = {}) {
  return {
    'User-Agent': config.ua,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    ...extra,
  };
}

async function request(url, { method = 'GET', body, extraHeaders, timeout = 12000, retries = 2 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        method,
        headers: headers(extraHeaders),
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new HttpError(`HTTP ${res.status}`, res.status, url, text.slice(0, 300));
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(350 * (attempt + 1));
    }
  }
  throw lastErr;
}

export async function fetchJson(url, opts = {}) {
  const res = await request(url, opts);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError('响应不是合法 JSON', res.status, url, text.slice(0, 300));
  }
}

export async function fetchText(url, opts = {}) {
  const res = await request(url, opts);
  return res.text();
}

export async function fetchBuffer(url, opts = {}) {
  const res = await request(url, opts);
  return Buffer.from(await res.arrayBuffer());
}

export async function postJson(url, body, opts = {}) {
  return fetchJson(url, {
    ...opts,
    method: 'POST',
    body,
    extraHeaders: { 'Content-Type': 'application/json', ...(opts.extraHeaders || {}) },
  });
}

export { HttpError };
