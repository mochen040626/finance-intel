import { fetchJson } from '../http.js';

const SEC_UA = 'finance-intel/0.6 (personal local research)';
const TTL_MS = 30 * 60 * 1000;
const cache = new Map();

const METRIC_TAGS = [
  {
    key: 'revenue',
    tags: ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet', 'RevenueFromContractWithCustomerIncludingAssessedTax'],
  },
  { key: 'grossProfit', tags: ['GrossProfit'] },
  { key: 'operatingIncome', tags: ['OperatingIncomeLoss'] },
  { key: 'netIncome', tags: ['NetIncomeLoss'] },
  { key: 'netIncomeAttributable', tags: ['NetIncomeLossAttributableToParent'] },
  { key: 'dilutedEps', tags: ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted'], perShare: true },
  { key: 'totalAssets', tags: ['Assets'] },
  { key: 'totalLiabilities', tags: ['Liabilities'] },
  { key: 'cash', tags: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'] },
  { key: 'operatingCashFlow', tags: ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'] },
];

const IFRS_TAGS = [
  { key: 'revenue', tags: ['Revenue'] },
  { key: 'grossProfit', tags: ['GrossProfit'] },
  { key: 'operatingIncome', tags: ['ProfitLossFromOperatingActivities'] },
  { key: 'netIncome', tags: ['ProfitLoss'] },
  { key: 'netIncomeAttributable', tags: ['ProfitLossAttributableToOwnersOfParent'] },
  { key: 'dilutedEps', tags: ['DilutedEarningsLossPerShare'], perShare: true },
  { key: 'totalAssets', tags: ['Assets'] },
  { key: 'totalLiabilities', tags: ['Liabilities'] },
  { key: 'cash', tags: ['CashAndCashEquivalents'] },
  { key: 'operatingCashFlow', tags: ['CashFlowsFromUsedInOperatingActivities'] },
];

function trimCache() {
  if (cache.size <= 6) return;
  const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
  if (oldest) cache.delete(oldest[0]);
}

export async function fetchCompanyFacts(cik) {
  const key = String(cik);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.json;
  const json = await fetchJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, '0')}.json`, {
    extraHeaders: { 'User-Agent': SEC_UA, Accept: 'application/json' },
    timeout: 60000,
    retries: 1,
  });
  cache.set(key, { at: Date.now(), json });
  trimCache();
  return json;
}

function daysBetween(start, end) {
  if (!start || !end) return null;
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86400000) : null;
}

function periodOf(entry) {
  const days = daysBetween(entry.start, entry.end);
  if (days === null) return 'instant';
  if (days <= 100) return 'quarter';
  if (days <= 220) return 'half_year';
  if (days <= 300) return 'nine_months';
  return 'year';
}

function unitOf(units, perShare) {
  if (!units) return null;
  const keys = Object.keys(units);
  if (perShare) return keys.find((k) => k.includes('/')) || keys[0] || null;
  return keys.find((k) => k === 'USD') || keys.find((k) => !k.includes('/')) || keys[0] || null;
}

function extractFromFacts(facts, namespace, defs, accession, form) {
  const ns = facts?.[namespace];
  if (!ns) return [];
  const out = [];
  for (const def of defs) {
    for (const tag of def.tags) {
      const tagNode = ns[tag];
      if (!tagNode?.units) continue;
      const unitKey = unitOf(tagNode.units, def.perShare);
      if (!unitKey) continue;
      const all = tagNode.units[unitKey] || [];
      const entries = all.filter((x) => x.accn === accession);
      if (!entries.length) continue;
      const seen = new Set();
      const values = entries
        .filter((x) => Number.isFinite(Number(x.val)))
        .filter((x) => {
          const key = `${x.start || ''}|${x.end}|${x.val}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .sort((a, b) => (b.end || '').localeCompare(a.end || '') || (daysBetween(a.start, a.end) || 0) - (daysBetween(b.start, b.end) || 0))
        .slice(0, 4)
        .map((x) => ({
          raw: String(x.val),
          value: Number(x.val),
          reported: Number(x.val),
          column: x.end || '',
          start: x.start || null,
          end: x.end || null,
          period: periodOf(x),
          fy: x.fy ?? null,
          fp: x.fp ?? null,
          form: x.form || '',
          accn: x.accn || '',
          tag,
        }));
      if (!values.length) continue;
      out.push({
        key: def.key,
        label: tag,
        tag,
        values,
        currency: unitKey.includes('/') ? unitKey.split('/')[0] : unitKey,
        scale: 1,
        scaleLabel: 'as_reported',
        perShare: Boolean(def.perShare),
        confidence: 'high',
        source: 'sec-xbrl',
        form,
      });
      break;
    }
  }
  return out;
}

export function extractXbrlFacts(json, { accession, form = '', title = '' } = {}) {
  const facts = json?.facts || {};
  let metrics = extractFromFacts(facts, 'us-gaap', METRIC_TAGS, accession, form);
  if (!metrics.length) metrics = extractFromFacts(facts, 'ifrs-full', IFRS_TAGS, accession, form);
  if (!metrics.length) {
    return {
      available: false,
      parserVersion: '1.0.0',
      source: 'sec-xbrl',
      reason: `XBRL 未找到 accession ${accession} 的财报科目`,
      form,
      title,
    };
  }
  const currency = metrics.find((m) => m.currency)?.currency || null;
  return {
    available: true,
    parserVersion: '1.0.0',
    kind: 'financial',
    form,
    title,
    source: 'sec-xbrl',
    note: 'SEC Archives HTML 不可达，使用 data.sec.gov XBRL companyfacts 兜底；未抽取风险段落与指引，数字仍可追溯到 accession',
    currency,
    scale: 'as_reported',
    scaleFactor: 1,
    metrics,
    riskFactors: null,
    guidance: [],
    items: [],
    tablesSeen: 0,
    textLength: 0,
  };
}

export async function extractXbrlForFiling({ cik, accession, form, title }) {
  const json = await fetchCompanyFacts(cik);
  return extractXbrlFacts(json, { accession, form, title });
}
