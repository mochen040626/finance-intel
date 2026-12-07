#!/usr/bin/env node
// 港美股实体候选同步：用公开接口核对代码、名称与 SEC CIK，输出候选清单供人工审核。
// 不修改源码；审核后把确认的长别名写入 src/intel/global-extra.js 与 SEC_CIK_FALLBACK。
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/config.js';
import { quoteMany, searchRemote } from '../src/sources/eastmoney.js';
import { fetchJson } from '../src/http.js';
import { sleep } from '../src/utils.js';

const SEC_UA = 'finance-intel/0.6 (personal local research)';

const HK_CODES = [
  '00941', '00883', '00857', '00386', '02628', '02318', '00939', '01398',
  '03988', '01288', '00981', '01211', '02333', '00175', '02020', '09633',
  '06862', '09992', '02269', '06160', '01801', '01093', '01177', '00762',
  '00728', '00902', '01088', '02899', '02388', '00011', '02382', '02018',
  '00285', '01347', '00020', '09961', '09901', '09987', '09626', '02390',
  '09898', '02423', '02618', '00992', '00992', '06618', '00268', '03888',
];

const US_TICKERS = [
  'SMCI', 'PLTR', 'UBER', 'ABNB', 'SBUX', 'NKE', 'WMT', 'PG', 'UNH', 'CRM',
  'ADBE', 'TXN', 'AMAT', 'LRCX', 'KLAC', 'DELL', 'HPQ', 'WDC', 'MRK', 'ABBV',
  'PEP', 'COST', 'HD', 'V', 'MA', 'BLK', 'MS', 'WFC', 'LMT', 'RTX', 'CAT',
  'F', 'GE', 'UPS', 'FDX', 'DAL', 'TCOM', 'EDU', 'TAL', 'YUMC', 'BILI',
  'BEKE', 'FUTU', 'VIPS', 'IQ', 'ZH', 'WB', 'ZTO', 'KC', 'GDS', 'ATHM',
];

async function mapUsSecid(ticker) {
  const rows = await searchRemote(ticker, 10);
  const hit =
    rows.find((r) => String(r.code).toUpperCase() === ticker && /UsStock/i.test(r.classify || '')) ||
    rows.find((r) => String(r.code).toUpperCase() === ticker);
  return hit?.secid || null;
}

async function usCik(ticker) {
  const url = `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(`"${ticker}"`)}&forms=10-K,10-Q,20-F`;
  const json = await fetchJson(url, { extraHeaders: { 'User-Agent': SEC_UA, Accept: 'application/json' }, timeout: 30000, retries: 1 });
  const re = new RegExp(`\\(${ticker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)\\s+\\(CIK (\\d{10})\\)`, 'i');
  for (const hit of json?.hits?.hits || []) {
    for (const name of hit?._source?.display_names || []) {
      const m = String(name).match(re);
      if (m) {
        const cik = String(Number(m[1]));
        try {
          const sub = await fetchJson(`https://data.sec.gov/submissions/CIK${m[1]}.json`, {
            extraHeaders: { 'User-Agent': SEC_UA },
            timeout: 30000,
            retries: 1,
          });
          const tickers = (sub?.tickers || []).map((x) => String(x).toUpperCase());
          if (!tickers.length || tickers.includes(ticker)) {
            return { cik, name: sub?.name || '' };
          }
        } catch {
          return { cik, name: '', unverified: true };
        }
      }
    }
  }
  return null;
}

async function main() {
  const hkUnique = [...new Set(HK_CODES)];
  const hkQuotes = await quoteMany(hkUnique.map((code) => ({ secid: `116.${code}` })));
  const hkByCode = new Map(hkQuotes.map((q) => [String(q.code).padStart(5, '0'), q]));
  const hk = [];
  for (const code of hkUnique) {
    const q = hkByCode.get(code);
    if (!q?.name) {
      console.log(`SKIP HK ${code} 行情未返回`);
      continue;
    }
    hk.push({ market: 'HK', code, secid: `116.${code}`, name: q.name, price: q.price, currency: q.currency });
  }

  const us = [];
  for (const ticker of US_TICKERS) {
    try {
      const secid = await mapUsSecid(ticker);
      if (!secid) {
        console.log(`SKIP US ${ticker} 东财未找到`);
        continue;
      }
      const [q] = await quoteMany([{ secid }]);
      const cik = await usCik(ticker);
      if (!cik) {
        console.log(`SKIP US ${ticker} 未核对到 CIK`);
        continue;
      }
      us.push({
        market: 'US',
        ticker,
        secid,
        name: q?.name || cik.name,
        exchangeName: cik.name,
        cik: cik.cik,
        price: q?.price,
        currency: q?.currency || 'USD',
        unverified: Boolean(cik.unverified),
      });
      console.log(`OK   US ${ticker} ${q?.name || cik.name} CIK ${cik.cik}${cik.unverified ? ' (未二次核验)' : ''}`);
    } catch (err) {
      console.log(`SKIP US ${ticker} ${err.message}`);
    }
    await sleep(180);
  }

  const out = {
    generatedAt: new Date().toISOString(),
    source: '东财行情 + SEC EDGAR 全文检索/submissions',
    hk,
    us,
  };
  const file = path.join(ROOT, 'data', 'entity-candidates.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`\nHK ${hk.length} 家，US ${us.length} 家 → ${file}`);
  console.log('审核规则：只收录长度 >= 3 且无通用词歧义的中文全名；短别名必须配 requireNear/rejectAfter 并补反例。');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
