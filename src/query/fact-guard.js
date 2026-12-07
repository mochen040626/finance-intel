// LLM 输出事实守卫：结构化结果之外的数字、URL、来源一律拒绝。
// 只覆盖阿拉伯数字；中文数字（如「三家」）不在覆盖范围内，系统提示要求模型使用阿拉伯数字。

function walk(value, fn) {
  if (value === null || value === undefined) return;
  if (typeof value === 'number') return fn.number(value);
  if (typeof value === 'string') return fn.string(value);
  if (Array.isArray(value)) {
    for (const v of value) walk(v, fn);
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      fn.key(k, v);
      walk(v, fn);
    }
  }
}

export function collectAllowed(structured) {
  const numbers = new Set();
  const urls = new Set();
  const sources = new Set();
  const addNumberText = (s) => {
    for (const m of String(s).matchAll(/\d+(?:\.\d+)?/g)) numbers.add(Number(m[0]));
  };
  walk(structured, {
    number: (n) => {
      if (Number.isFinite(n)) numbers.add(n);
    },
    string: (s) => {
      addNumberText(s);
      if (/^https?:\/\//i.test(s)) urls.add(normalizeUrl(s));
    },
    key: (k, v) => {
      if (typeof v === 'string' && /^(source|media|publisher|org|from)$/i.test(k) && v.trim()) sources.add(v.trim());
    },
  });
  return { numbers, urls, sources };
}

export function normalizeUrl(raw) {
  try {
    const u = new URL(String(raw).replace(/[),.;，。；]+$/, ''));
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  } catch {
    return String(raw);
  }
}

const UNIT_FACTORS = [
  ['万亿', 1e12],
  ['千万', 1e7],
  ['百万', 1e6],
  ['十亿', 1e9],
  ['亿', 1e8],
  ['万', 1e4],
  ['千', 1e3],
  ['%', 1],
  ['％', 1],
];

export function extractNumericClaims(text) {
  const source = String(text || '');
  const claims = [];
  const re = /(?<![\w.])(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(万亿|千万|百万|十亿|亿|万|千|%|％)?/g;
  for (const m of source.matchAll(re)) {
    const start = m.index;
    const beforeLine = source.slice(0, start);
    const after = source.slice(start + m[0].length);
    if (/(^|\n)\s*$/.test(beforeLine) && /^[.、)）]/.test(after)) continue;
    const raw = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(raw)) continue;
    const unit = m[2] || '';
    const factor = UNIT_FACTORS.find(([u]) => u === unit)?.[1] || 1;
    claims.push({ raw, unit, value: raw * factor, text: m[0].trim(), index: start });
  }
  return claims;
}

export function extractUrls(text) {
  return [...String(text || '').matchAll(/https?:\/\/[^\s"'<>，。；;)\]]+/gi)].map((m) => normalizeUrl(m[0]));
}

export function extractDeclaredSources(text) {
  const out = [...String(text || '').matchAll(/来源\s*[:：]\s*([^\s，。；;）)【】]+)/g)].map((m) => m[1].trim());
  for (const m of String(text || '').matchAll(/据\s*([^\s，。；;）)【】]{2,12})\s*(?:报道|消息|透露|称)/g)) out.push(m[1].trim());
  return out;
}

const FORBIDDEN_ADVICE = /满仓|梭哈|稳赚|保证收益|必涨|(?<!不)建议(?:立即)?买入|(?<!不)建议(?:立即)?卖出|立即买入|立即卖出|加杠杆|all\s*in/i;

function sourceAllowed(declared, allowed) {
  if (!declared) return true;
  const norm = (s) => String(s).replace(/\s+/g, '').toLowerCase();
  const d = norm(declared);
  for (const s of allowed) {
    const a = norm(s);
    if (a === d || a.includes(d) || d.includes(a)) return true;
  }
  return false;
}

export function checkFactConsistency(text, structured) {
  const t = String(text || '');
  if (!t.trim()) return { ok: false, reason: '空文本', offending: [] };
  const allowed = collectAllowed(structured);
  const noUrls = t.replace(/https?:\/\/[^\s"'<>，。；;)\]]+/gi, ' ');
  const offending = [];
  for (const claim of extractNumericClaims(noUrls)) {
    const tolerance = Math.max(0.05, Math.abs(claim.value) * 0.02);
    const candidates = [claim.value, -claim.value];
    let hit = false;
    for (const v of allowed.numbers) {
      for (const c of candidates) {
        if (Math.abs(v - c) <= tolerance) {
          hit = true;
          break;
        }
        if (claim.unit === '%' && Math.abs(v - c / 100) <= tolerance / 100) {
          hit = true;
          break;
        }
      }
      if (hit) break;
    }
    if (!hit) offending.push({ type: 'number', value: claim.text, index: claim.index });
  }
  for (const url of extractUrls(t)) {
    if (!allowed.urls.has(url)) offending.push({ type: 'url', value: url });
  }
  for (const source of extractDeclaredSources(t)) {
    if (!sourceAllowed(source, allowed.sources)) offending.push({ type: 'source', value: source });
  }
  const advice = t.match(FORBIDDEN_ADVICE);
  if (advice) offending.push({ type: 'advice', value: advice[0] });
  if (offending.length) {
    return {
      ok: false,
      reason: `LLM 输出包含结构化结果之外的内容：${offending.slice(0, 4).map((x) => `${x.type}=${x.value}`).join('；')}`,
      offending,
      allowed: { numbers: allowed.numbers.size, urls: allowed.urls.size, sources: allowed.sources.size },
    };
  }
  return { ok: true, offending: [], allowed: { numbers: allowed.numbers.size, urls: allowed.urls.size, sources: allowed.sources.size } };
}
