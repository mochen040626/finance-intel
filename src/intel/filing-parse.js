import { stripHtml } from '../utils.js';

export const FILING_PARSER_VERSION = '1.1.0';

const ENTITY_MAP = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  times: '×',
  middot: '·',
};

export function decodeEntities(s = '') {
  return String(s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (code === 160) return ' ';
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITY_MAP[e.toLowerCase()] ?? m;
  });
}

function cellText(html) {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function htmlToText(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[\u00a0\u202f]/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseHtmlTables(html) {
  const source = String(html || '');
  const tables = [];
  for (const tableMatch of source.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const before = source.slice(Math.max(0, tableMatch.index - 3000), tableMatch.index);
    const rows = [];
    for (const rowMatch of tableMatch[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = [];
      for (const cellMatch of rowMatch[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)) {
        cells.push(cellText(cellMatch[1]));
      }
      if (cells.some((c) => c)) rows.push(cells);
    }
    if (rows.length) tables.push({ index: tables.length, rows, context: htmlToText(before) });
  }
  return tables;
}

const SCALE_WORDS = [
  [/\b(in|amounts?\s+in)\s+thousands?\b/i, 1e3, 'thousands'],
  [/\b(in|amounts?\s+in)\s+millions?\b/i, 1e6, 'millions'],
  [/\b(in|amounts?\s+in)\s+billions?\b/i, 1e9, 'billions'],
  [/千港元|千元/g, 1e3, 'thousands'],
  [/百萬港元|百万港元|百万元|百萬元/g, 1e6, 'millions'],
  [/億港元|亿港元|亿元|億元/g, 1e8, 'billions_cn'],
];

export function parseScale(text) {
  const s = String(text || '');
  for (const [re, factor, label] of SCALE_WORDS) {
    if (re.test(s)) return { factor, label };
  }
  return { factor: 1, label: 'as_reported' };
}

export function detectCurrency(text) {
  const s = String(text || '');
  const count = (re, weight) => (s.match(re) || []).length * weight;
  const scores = {
    USD: count(/U\.S\.\s*dollars?/gi, 4) + count(/\bUSD\b/gi, 4) + count(/(?<!HK)(?<!NT)\$/g, 1),
    CNY: count(/RMB|Renminbi|人民币|人民幣/gi, 4) + count(/¥/g, 1),
    HKD: count(/HK\$|港元|港币|港幣/gi, 4),
    TWD: count(/NT\$|新台幣|新台币/gi, 4),
    EUR: count(/€|EUR\b/gi, 4),
    GBP: count(/£|GBP\b/gi, 4),
  };
  let best = null;
  let bestScore = 0;
  for (const cur of ['USD', 'CNY', 'HKD', 'TWD', 'EUR', 'GBP']) {
    if (scores[cur] > bestScore) {
      best = cur;
      bestScore = scores[cur];
    }
  }
  return best;
}

export function parseCellNumber(raw) {
  const t = String(raw || '')
    .replace(/[\u00a0\u202f]/g, ' ')
    .trim();
  if (!t || /^[—–\-*†]+$/.test(t)) return null;
  const negative = /^\(.*\)$/.test(t) || /^[−-]/.test(t);
  const m = t.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/);
  if (!m) return null;
  let n = Number(m[0].replace(/,/g, ''));
  if (!Number.isFinite(n) || Math.abs(n) > 1e15) return null;
  if (negative) n = -Math.abs(n);
  return n;
}

function normalizeLabel(s) {
  return String(s || '')
    .replace(/^[（(]\s*\d+\s*[)）]\s*/, '')
    .replace(/\s*[（(]\s*\d+\s*[)）]\s*$/, '')
    .replace(/^[*†\s]+|[*†\s]+$/g, '')
    .replace(/[：:]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const SEC_METRICS = [
  {
    key: 'revenue',
    re: /^(?:total\s+)?(?:net\s+)?(?:sales|revenues?|net revenues?|total revenues?|total net sales|revenue from operations)$/i,
  },
  { key: 'grossProfit', re: /^gross profit(?: \(loss\))?$/i },
  { key: 'operatingIncome', re: /^operating income(?: \(loss\))?$/i },
  { key: 'netIncome', re: /^net income(?: \(loss\))?$/i },
  { key: 'netIncomeAttributable', re: /^net income(?: \(loss\))? attributable to [a-z0-9 .,&'-]+$/i },
  { key: 'dilutedEps', re: /^(?:diluted(?: earnings| income| net income| loss)?(?: \(loss\))? per share|earnings(?: \(loss\))? per share\s*[—–-]\s*diluted|diluted\s*[—–-]\s*per share|diluted)(?:\s|$)/i, perShare: true },
  { key: 'totalAssets', re: /^total assets$/i },
  { key: 'totalLiabilities', re: /^total liabilities$/i },
  { key: 'cash', re: /^cash and cash equivalents(?:\s*\(note.*)?$/i },
  { key: 'operatingCashFlow', re: /^(?:net cash (?:provided by|provided \(used in\)|from)|net cash provided by \(used in\)) operating activities$/i },
];

const HK_METRICS = [
  { key: 'revenue', re: /^(收入|收益|營業額|营业额|總收入|总收入)$/ },
  { key: 'grossProfit', re: /^毛利(率)?$/ },
  { key: 'operatingIncome', re: /^(經營溢利|经营溢利|經營利潤|经营利润)$/ },
  { key: 'netIncome', re: /^(純利|纯利|淨利潤|净利润|除稅後溢利|除税后溢利)$/ },
  { key: 'netIncomeAttributable', re: /^(本公司擁有人應佔溢利|本公司拥有人应占溢利|股東應佔溢利|股东应占溢利)$/ },
  { key: 'dilutedEps', re: /^(每股盈利|每股收益|每股基本盈利|每股攤薄盈利|每股摊薄盈利)$/, perShare: true },
  { key: 'totalAssets', re: /^(總資產|总资产)$/ },
  { key: 'totalLiabilities', re: /^(總負債|总负债)$/ },
  { key: 'cash', re: /^(現金及現金等價物|现金及现金等价物)$/ },
];

function headerOf(tables, table) {
  let best = [];
  let bestScore = 0;
  for (const row of table.rows.slice(0, 6)) {
    const hits = row.filter((c) => /20\d{2}|three months|six months|nine months|year ended|截至|三個月|六个月|六個月|年度|期間|期间/i.test(c));
    if (!hits.length) continue;
    const score = hits.length + (hits.some((c) => /20\d{2}/.test(c)) ? 5 : 0) + (hits.length >= 2 ? 2 : 0);
    if (score > bestScore) {
      best = hits.slice(0, 6);
      bestScore = score;
    }
  }
  return best;
}

function isCurrencyCell(s) {
  return /^[$€£¥]\s*$/.test(String(s || '').trim());
}

function rowValues(row, labelIndex, headers, def, scale) {
  return row
    .slice(labelIndex + 1)
    .filter((c) => c && !isCurrencyCell(c))
    .map((raw, idx) => {
      const n = parseCellNumber(raw);
      if (n === null) return null;
      return {
        raw: String(raw).trim(),
        value: def.perShare ? n : n * scale.factor,
        reported: n,
        column: headers[idx] || `col${idx + 1}`,
      };
    })
    .filter(Boolean)
    .slice(0, 4);
}

function extractMetrics(tables, defs, { currency, defaultCurrency = null, scale, form }) {
  const out = [];
  for (const def of defs) {
    let found = null;
    for (const table of tables) {
      const headers = headerOf(tables, table);
      const tableText = `${table.context} ${headers.join(' ')} ${table.rows.map((r) => r.join(' ')).join(' ')}`;
      const tableCurrency = defaultCurrency || detectCurrency(tableText) || currency || null;
      let section = null;
      let epsWindow = 0;
      const sections = table.rows.map((row) => {
        const text = row.join(' ');
        if (
          /(weighted average|shares outstanding|shares used|share count|average shares|平均股数|平均股數|加權平均|加权平均|股份數|股份数)/i.test(text) &&
          !/earnings per share\s*(?:[—–-]\s*)?diluted/i.test(text)
        ) {
          section = 'shares';
          epsWindow = 0;
        } else if (/earnings per share|per share data|每股/i.test(text)) {
          section = 'eps';
          epsWindow = 3;
        } else if (epsWindow > 0) {
          epsWindow--;
        } else {
          section = null;
        }
        return section;
      });
      for (let ri = 0; ri < table.rows.length; ri++) {
        const row = table.rows[ri];
        const labelIndex = row.findIndex((c) => c && /[A-Za-z\u4e00-\u9fa5]/.test(c) && !parseCellNumber(c));
        if (labelIndex < 0) continue;
        const label = normalizeLabel(row[labelIndex]);
        if (!def.re.test(label)) continue;
        const labelHasPerShare = /per share|每股/i.test(label);
        if (def.perShare && !labelHasPerShare && !(sections[ri] === 'eps' && /^(diluted|basic)\b/i.test(label))) continue;
        let values = rowValues(row, labelIndex, headers, def, scale);
        let usedLabel = label;
        if (!values.length && def.perShare) {
          for (let k = ri + 1; k < Math.min(ri + 6, table.rows.length); k++) {
            const sub = table.rows[k];
            const subIndex = sub.findIndex((c) => c && /[A-Za-z\u4e00-\u9fa5]/.test(c) && !parseCellNumber(c));
            if (subIndex < 0) continue;
            const subLabel = normalizeLabel(sub[subIndex]);
            if (!/net income|net earnings|net loss|净利|淨利/i.test(subLabel)) continue;
            const subValues = rowValues(sub, subIndex, headers, def, scale);
            if (subValues.length) {
              values = subValues;
              usedLabel = `${label} — ${subLabel}`;
              break;
            }
          }
        }
        if (!values.length) continue;
        found = { key: def.key, label: usedLabel, values, tableIndex: table.index, headers, currency: tableCurrency };
        break;
      }
      if (found) break;
    }
    if (found) {
      out.push({
        ...found,
        currency: found.currency,
        scale: def.perShare ? 1 : scale.factor,
        scaleLabel: def.perShare ? 'per_share' : scale.label,
        perShare: Boolean(def.perShare),
        confidence: 'high',
        form,
      });
    }
  }
  return out;
}

export function extractRiskFactors(text) {
  const s = String(text || '');
  const re = /\bItem\s+1A\.?\s*Risk Factors\b|\bRisk Factors\b/gi;
  const candidates = [];
  for (const m of s.matchAll(re)) {
    const rest = s.slice(m.index + m[0].length);
    if (rest.length < 300) continue;
    const end = rest.search(/\bItem\s+1B\b|\bItem\s+2\./i);
    let body = rest.slice(0, end > 200 ? end : 2400).trim();
    body = body.replace(/^["'”’)\]\s:—–-]+/, '').trim();
    if (body.length < 300) continue;
    let score = 0;
    if (/Item\s+1A/i.test(m[0])) score += 4;
    if (/^on pages|^of the company|^in (the|our)|^see\b|^refer to/i.test(body)) score -= 6;
    if (/^[A-Z\u4e00-\u9fa5]/.test(body)) score += 1;
    candidates.push({
      score,
      index: m.index,
      heading: m[0].trim(),
      text: body.slice(0, 2400),
      truncated: body.length > 2400,
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.index - b.index);
  const best = candidates[0];
  if (!best) return null;
  const { score, index, ...rest } = best;
  return rest;
}

export function extractGuidance(text) {
  const s = String(text || '');
  const sentences = s
    .split(/(?<=[.!?])\s+/)
    .map((x) => x.trim())
    .filter((x) => x.length >= 30 && x.length <= 420);
  const out = [];
  for (const sentence of sentences) {
    if (!/guidance|outlook|expects?\b|anticipates?\b|forecast|projects?\b/i.test(sentence)) continue;
    if (/in accordance with .*guidance|accounting guidance|guidance on|under .*guidance/i.test(sentence)) continue;
    if (!/\d/.test(sentence)) continue;
    if (out.some((x) => x.text === sentence)) continue;
    out.push({ text: sentence, numbers: [...new Set(sentence.match(/-?\d[\d,.]*/g) || [])].slice(0, 8) });
    if (out.length >= 5) break;
  }
  return out;
}

const MDA_PATTERNS = [
  {
    re: /\bItem\s+7\s*(?:[.:–—-]\s*)?(?:Management['’]?s\s+Discussion\s+and\s+Analysis(?:\s+of\s+Financial\s+Condition\s+and\s+Results\s+of\s+Operations)?|MD&A)\b/gi,
    stop: /\bItem\s+(?:7A|8)\.?\b/i,
    score: 3,
  },
  {
    re: /\bItem\s+2\s*(?:[.:–—-]\s*)?(?:Management['’]?s\s+Discussion\s+and\s+Analysis(?:\s+of\s+Financial\s+Condition\s+and\s+Results\s+of\s+Operations)?|MD&A)\b/gi,
    stop: /\bItem\s+(?:3|4)\.?\b/i,
    score: 2,
  },
  {
    re: /\bItem\s+5\s*(?:[.:–—-]\s*)?(?:Operating\s+and\s+Financial\s+Review\s+and\s+Prospects|Operating\s+and\s+Financial\s+Review)\b/gi,
    stop: /\bItem\s+(?:6|7)\.?\b/i,
    score: 2,
  },
];

/**
 * 抽取 MD&A / OFR 段落。HTML 已压成单行文本，表格目录中的重复标题会被长度与关键词打分过滤。
 * 某些 10-Q 正文没有 Item 编号，只写「This Management's Discussion and Analysis...」，因此额外匹配。
 */
export function extractMda(text, { form = '' } = {}) {
  const s = String(text || '');
  const genericStop = /^10-K/i.test(form) ? /\bItem\s+(?:7A|8)\.?\b/i : /^20-F/i.test(form) ? /\bItem\s+(?:6|7)\.?\b/i : /\bItem\s+(?:3|4)\.?\b/i;
  const patterns = [
    ...MDA_PATTERNS,
    {
      re: /(?:This\s+)?Management['’]?s\s+Discussion\s+and\s+Analysis(?:\s+of\s+Financial\s+Condition\s+and\s+Results\s+of\s+Operations)?\b/gi,
      stop: genericStop,
      score: 1,
    },
  ];
  const candidates = [];
  for (const pattern of patterns) {
    for (const m of s.matchAll(pattern.re)) {
      const rest = s.slice(m.index + m[0].length);
      if (rest.length < 250) continue;
      const stop = rest.search(pattern.stop);
      if (stop >= 0 && stop < 120) continue;
      const body = (stop > 0 ? rest.slice(0, stop) : rest).replace(/\s+/g, ' ').trim();
      if (body.length < 200) continue;
      let score = pattern.score;
      if (/results? of operations|revenue|net sales|营业收入|經營業績/i.test(body.slice(0, 1200))) score += 2;
      if (/\d/.test(body)) score += 1;
      if (/^[\d\s.,—-]+$/.test(body.slice(0, 40))) score -= 4;
      if (/^this\s+management'?s/i.test(m[0])) score += 1;
      if (/^(basis of presentation|results of operations|executive overview|overview)/i.test(body.slice(0, 120))) score += 1;
      candidates.push({ score, index: m.index, heading: m[0].replace(/\s+/g, ' ').trim(), body });
    }
  }
  candidates.sort((a, b) => b.score - a.score || b.index - a.index);
  const best = candidates[0];
  if (!best) return null;
  return {
    heading: best.heading,
    text: best.body.slice(0, 5000),
    length: best.body.length,
    truncated: best.body.length > 5000,
  };
}

function tableHaystack(table) {
  return `${table.context} ${table.rows.slice(0, 30).map((r) => r.join(' ')).join(' ')}`;
}

function compactTable(table, { maxRows = 18 } = {}) {
  const headers = headerOf([], table);
  const rows = table.rows
    .filter((r) => r.some((c) => parseCellNumber(c) !== null) && r.some((c) => c && parseCellNumber(c) === null))
    .slice(0, maxRows);
  if (!rows.length) return null;
  return {
    index: table.index,
    context: table.context.slice(-220),
    headers,
    rows: rows.map((r) => r.slice(0, 10)),
  };
}

/**
 * 分部/地区收入表：保留原始表格行，不做金额换算与推断。
 */
export function extractSegmentTables(tables) {
  const out = [];
  for (const table of tables) {
    const hay = tableHaystack(table);
    if (!/\bsegments?\b|reportable segments|分部|地區分部|地区分部|業務分部|业务分部/i.test(hay)) continue;
    const compact = compactTable(table);
    if (!compact) continue;
    out.push(compact);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * 指引/展望附近的表格：保留原始表格行，附上下文，便于人工核对。
 */
export function extractGuidanceTables(tables) {
  const out = [];
  for (const table of tables) {
    const context = table.context.slice(-1200);
    if (!/guidance|outlook|forecast|expects?\b|anticipates?\b|指引|展望|預計|预计|預期|预期/i.test(context)) continue;
    const compact = compactTable(table, { maxRows: 12 });
    if (!compact) continue;
    out.push(compact);
    if (out.length >= 4) break;
  }
  return out;
}

export function extractSegmentNarrative(text) {
  const sentences = String(text || '')
    .split(/(?<=[.!?])\s+/)
    .map((x) => x.trim())
    .filter((x) => x.length >= 40 && x.length <= 420);
  const out = [];
  for (const sentence of sentences) {
    if (!/\bsegment\b|分部|地區|地区/i.test(sentence)) continue;
    if (!/\b(revenue|sales|income|profit|margin)\b|收入|收益|溢利|利润|毛利率/i.test(sentence)) continue;
    if (!/\d/.test(sentence)) continue;
    out.push({ text: sentence, numbers: [...new Set(sentence.match(/-?\d[\d,.]*/g) || [])].slice(0, 8) });
    if (out.length >= 5) break;
  }
  return out;
}

export function parseSecFilingText(html, { form = '', title = '' } = {}) {
  const text = htmlToText(html);
  const tables = parseHtmlTables(html);
  const tableText = tables.map((t) => t.context).join(' ');
  const context = `${text.slice(0, 4000)} ${tableText}`;
  const scale = parseScale(context);
  const globalCurrency = detectCurrency(context);
  const financialForms = /^(10-K|10-Q|20-F|40-F)(\/A)?$/i.test(form);
  const defaultCurrency = /^(10-K|10-Q|8-K|6-K)/i.test(form) ? 'USD' : null;
  const metrics = financialForms ? extractMetrics(tables, SEC_METRICS, { currency: globalCurrency, defaultCurrency, scale, form }) : [];
  const currency = metrics.find((m) => m.currency)?.currency || defaultCurrency || globalCurrency || null;
  const riskFactors = financialForms ? extractRiskFactors(text) : null;
  const guidance = financialForms ? extractGuidance(text) : [];
  const mda = financialForms ? extractMda(text, { form }) : null;
  const segments = financialForms ? extractSegmentTables(tables) : [];
  const guidanceTables = financialForms ? extractGuidanceTables(tables) : [];
  const segmentNarrative = financialForms ? extractSegmentNarrative(text) : [];
  const items = [];
  for (const m of text.matchAll(/\bItem\s+(\d{1,2}\.\d{2})\s+([A-Z][A-Za-z ,'&()-]{2,80})/g)) {
    const item = `Item ${m[1]} ${m[2].trim()}`;
    if (!items.includes(item)) items.push(item);
    if (items.length >= 12) break;
  }
  return {
    available: true,
    parserVersion: FILING_PARSER_VERSION,
    source: 'sec-html',
    kind: financialForms ? 'financial' : 'event',
    form,
    title,
    currency,
    currencyAssumption: defaultCurrency ? 'SEC 10-K/10-Q 默认按 USD；20-F/40-F 按表内币种识别' : null,
    scale: scale.label,
    scaleFactor: scale.factor,
    metrics,
    riskFactors,
    guidance,
    mda,
    segments,
    segmentNarrative,
    guidanceTables,
    items,
    tablesSeen: tables.length,
    textLength: text.length,
  };
}

export function classifyHkexTitle(title) {
  const t = String(title || '');
  if (/業績|业绩/.test(t)) return '业绩公告';
  if (/年報|年报/.test(t)) return '年报';
  if (/中期報告|中期报告|半年報|半年报/.test(t)) return '中报';
  if (/季度|第一季|第二季|第三季|第四季/.test(t)) return '季报';
  if (/月報表|月报表/.test(t)) return '月报表';
  if (/配股|供股|公開發售|公开发售|供股權/.test(t)) return '再融资';
  if (/回購|回购/.test(t)) return '回购';
  if (/董事|公司秘書|公司秘书|行政總裁|行政总裁/.test(t)) return '人事变动';
  if (/股東週年大會|股东周年大会|股東特別大會|股东特别大会/.test(t)) return '股东大会';
  if (/須予披露|须予披露|重大交易|關連交易|关联交易/.test(t)) return '重大交易';
  if (/盈利警告|盈利预告|業績預告|业绩预告/.test(t)) return '业绩预告';
  return '公告';
}

const CN_DIGITS = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

export function cnNumber(s) {
  const t = String(s || '');
  if (/^\d+$/.test(t)) return Number(t);
  if (t === '十') return 10;
  if (t.startsWith('十')) return 10 + (CN_DIGITS[t[1]] || 0);
  if (t.includes('十')) {
    const [a, b] = t.split('十');
    return (CN_DIGITS[a] || 1) * 10 + (CN_DIGITS[b] || 0);
  }
  if (t.length === 1) return CN_DIGITS[t] ?? null;
  let n = 0;
  for (const ch of t) {
    if (CN_DIGITS[ch] === undefined) return null;
    n = n * 10 + CN_DIGITS[ch];
  }
  return n;
}

export function parseChinesePeriod(title) {
  const t = String(title || '');
  const yearMatch = t.match(/截至\s*([零一二三四五六七八九\d]{4})\s*年\s*([零一二三四五六七八九十\d]{1,3})\s*月\s*([零一二三四五六七八九十\d]{1,3})\s*日/);
  if (!yearMatch) return null;
  const year = cnNumber(yearMatch[1]);
  const month = cnNumber(yearMatch[2]);
  const day = cnNumber(yearMatch[3]);
  if (!year || !month || !day) return null;
  const p = (n) => String(n).padStart(2, '0');
  const periodLabel = /六個月|六个月|半年度|中期/.test(t) ? '半年' : /三個月|三个月|季度/.test(t) ? '季度' : /年度|全年/.test(t) ? '年度' : null;
  return {
    endDate: `${year}-${p(month)}-${p(day)}`,
    periodLabel,
    source: yearMatch[0],
  };
}

export function parseHkexHtml(html, { title = '', fileLink = '' } = {}) {
  const text = htmlToText(html);
  const tables = parseHtmlTables(html);
  const context = `${text.slice(0, 4000)} ${tables.map((t) => t.context).join(' ')}`;
  const scale = parseScale(context);
  const globalCurrency = detectCurrency(context);
  const metrics = extractMetrics(tables, HK_METRICS, { currency: globalCurrency, scale, form: 'HKEX' });
  const currency = metrics.find((m) => m.currency)?.currency || globalCurrency || null;
  return {
    available: true,
    parserVersion: FILING_PARSER_VERSION,
    source: 'hkex-html',
    kind: metrics.length ? 'financial' : 'event',
    form: 'HKEX',
    title,
    category: classifyHkexTitle(title),
    period: parseChinesePeriod(title),
    currency,
    scale: scale.label,
    scaleFactor: scale.factor,
    metrics,
    riskFactors: null,
    guidance: [],
    items: [],
    tablesSeen: tables.length,
    textLength: text.length,
    excerpt: text.slice(0, 800),
    fileLink,
  };
}

export function parseHkexDocument({ html, title = '', fileLink = '', contentType = '' } = {}) {
  const link = String(fileLink || '').toLowerCase();
  if (/\.pdf(?:$|\?)/.test(link) || /pdf/i.test(contentType)) {
    return {
      available: false,
      parserVersion: FILING_PARSER_VERSION,
      reason: '港交所公告为 PDF，零依赖环境不做 PDF 文本抽取；已保留原文链接与公告分类',
      category: classifyHkexTitle(title),
      period: parseChinesePeriod(title),
      title,
      fileLink,
    };
  }
  if (!html) {
    return {
      available: false,
      parserVersion: FILING_PARSER_VERSION,
      reason: '未获取到公告正文',
      category: classifyHkexTitle(title),
      period: parseChinesePeriod(title),
      title,
      fileLink,
    };
  }
  return parseHkexHtml(html, { title, fileLink });
}

export function normalizeOcrText(raw) {
  let t = String(raw || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  for (let i = 0; i < 4; i++) {
    t = t.replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '$1');
  }
  t = t.replace(/([\u3400-\u9fff])\s+([，。；：、！？％（）《》【】])/g, '$1$2').replace(/([，。；：、！？％（）《》【】])\s+(?=[\u3400-\u9fff])/g, '$1');
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

export function parseHkexPdfText(rawText, { title = '', fileLink = '', ocr = {} } = {}) {
  const text = normalizeOcrText(rawText);
  const category = classifyHkexTitle(title);
  const period = parseChinesePeriod(title);
  const financial = /业绩公告|年报|中报|季报/.test(category);
  const flat = text.replace(/\s+/g, ' ').trim();
  return {
    available: true,
    parserVersion: FILING_PARSER_VERSION,
    source: 'hkex-pdf-ocr',
    kind: financial ? 'financial-text' : 'text',
    form: 'HKEX-PDF',
    title,
    category,
    period,
    currency: null,
    metrics: [],
    riskFactors: null,
    guidance: [],
    items: [],
    text: text.slice(0, 24000),
    textLength: text.length,
    excerpt: flat.slice(0, 1200),
    ocr: {
      engine: 'windows-media-ocr',
      language: ocr.language || null,
      pages: ocr.pages || null,
      read: ocr.read || null,
      pageErrors: ocr.errors || 0,
      approximate: true,
    },
    warnings: [
      'PDF 文本由 Windows OCR 识别，可能存在个别字符误差',
      '未从 OCR 文本抽取结构化财务数字，金额与科目请以原文 PDF 为准',
    ],
    fileLink,
  };
}

export function summarizeParsedForIntel(parsed) {
  if (!parsed?.available) return parsed?.reason || '公告全文不可用';
  const parts = [];
  if (parsed.source === 'sec-xbrl') parts.push('SEC XBRL');
  else if (parsed.source === 'sec-html') parts.push('SEC 全文');
  else if (parsed.source === 'hkex-html') parts.push('港交所 HTML');
  else if (parsed.source === 'hkex-pdf-ocr') parts.push('港交所 PDF OCR');
  if (parsed.category) parts.push(parsed.category);
  if (parsed.period?.endDate) parts.push(`报告期 ${parsed.period.endDate}`);
  for (const m of (parsed.metrics || []).slice(0, 4)) {
    const v = m.values?.[0];
    if (!v) continue;
    const num = m.perShare ? v.reported : v.value;
    const unit = m.perShare ? `${m.currency || ''}/股` : m.currency || '';
    parts.push(`${m.label} ${num}${unit ? ` ${unit}` : ''}`);
  }
  if (parsed.mda?.text) parts.push(`MD&A ${parsed.mda.length} 字`);
  if (parsed.segments?.length) parts.push(`分部表 ${parsed.segments.length} 张`);
  if (parsed.guidanceTables?.length) parts.push(`指引表 ${parsed.guidanceTables.length} 张`);
  if (parsed.source === 'hkex-pdf-ocr' && parsed.excerpt) parts.push(parsed.excerpt.slice(0, 140));
  if (!parts.length) parts.push(parsed.kind === 'event' ? '事件公告' : '公告');
  return parts.join('｜');
}
