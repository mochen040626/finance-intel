// 港美股常见公司实体表。
// symbols 首个为查询主代码；双重上市的公司同时写入两地代码，便于两边证据链都能命中。
// requireNear / rejectNear 在提及前后 32 字内匹配；rejectAfter / rejectBefore 只看紧邻后缀/前缀，
// 用于区分「京东方」「小米粥」「阿里地区」这类共享词根的歧义写法。

import { EXTRA_ENTITIES } from './global-extra.js';

const WINDOW = 32;

const CORE_ENTITIES = [
  // 港股
  { name: '腾讯控股', symbols: ['116.00700'], aliases: ['腾讯控股', '腾讯'] },
  { name: '腾讯音乐', symbols: ['106.TME', '116.01698'], aliases: ['腾讯音乐'], tickers: ['TME'] },
  {
    name: '阿里巴巴',
    symbols: ['106.BABA', '116.09988'],
    aliases: [
      { key: '阿里巴巴', rejectNear: /四十大盗|童话|寓言/ },
      {
        key: '阿里',
        requireNear: /阿里巴巴|阿里(集团|云|巴巴|控股|港股|美股|股价|财报|业绩|回购|大模型|通义|千问|国际|科技股|涨|跌|高开|低开|盘中|市值|配股|上市|公告)/,
        rejectAfter: /^地区/,
      },
    ],
    tickers: ['BABA'],
  },
  { name: '美团', symbols: ['116.03690'], aliases: ['美团'] },
  {
    name: '小米集团',
    symbols: ['116.01810'],
    aliases: [
      '小米集团',
      {
        key: '小米',
        requireNear: /小米(集团|汽车|手机|SU7|YU7|澎湃|生态|之家|概念|控股|港股|股价|财报|业绩|发布会|发布|造车|芯片|大模型|科技股|涨|跌|高开|低开|盘中|市值|回购|配股|上市|公告)|雷军/,
        rejectAfter: /^(粥|椒|辣|饭|面粉|期货|产区|收购价|批发价|价格|种植|亩产|丰收|谷物|杂粮)/,
      },
    ],
  },
  {
    name: '京东集团',
    symbols: ['105.JD', '116.09618'],
    aliases: [
      '京东集团',
      {
        key: '京东',
        requireNear: /京东(集团|物流|商城|科技|控股|港股|美股|股价|财报|业绩|外卖|即时零售|科技股|涨|跌|高开|低开|盘中|市值|回购|配股|上市|公告)/,
        rejectAfter: /^(方|地区)/,
      },
    ],
  },
  { name: '网易', symbols: ['116.09999', '105.NTES'], aliases: ['网易'], tickers: ['NTES'] },
  { name: '百度', symbols: ['116.09888', '105.BIDU'], aliases: ['百度'], tickers: ['BIDU'] },
  {
    name: '快手',
    symbols: ['116.01024'],
    aliases: [
      {
        key: '快手',
        requireNear: /快手(科技|集团|-W|旗下|港股|股价|财报|业绩|短视频|直播|电商|科技股|涨|跌|高开|低开|上市|公告|市值|回购)/,
        rejectAfter: /^(菜|餐|美食|做法)/,
      },
    ],
  },
  { name: '香港交易所', symbols: ['116.00388'], aliases: ['香港交易所', '港交所'] },
  { name: '汇丰控股', symbols: ['116.00005', '106.HSBC'], aliases: ['汇丰控股', '汇丰'], tickers: ['HSBC'] },
  { name: '友邦保险', symbols: ['116.01299'], aliases: ['友邦保险', '友邦'] },
  { name: '理想汽车', symbols: ['105.LI', '116.02015'], aliases: ['理想汽车'] },
  { name: '小鹏汽车', symbols: ['106.XPEV', '116.09868'], aliases: ['小鹏汽车', '小鹏集团'], tickers: ['XPEV'] },
  { name: '蔚来', symbols: ['106.NIO', '116.09866'], aliases: ['蔚来'], tickers: ['NIO'] },

  // 美股
  {
    name: '苹果',
    symbols: ['105.AAPL'],
    aliases: [
      {
        key: '苹果',
        rejectAfter: /^(汁|期货|园|树|花|现货|价格|收购价|批发价|产区|种植|亩产|丰收)/,
        rejectNear: /红富士|嘎啦|水果|果农|果园|冷库/,
      },
    ],
    tickers: ['AAPL'],
  },
  { name: '微软', symbols: ['105.MSFT'], aliases: [{ key: '微软', rejectAfter: /^雅黑/ }], tickers: ['MSFT'] },
  { name: '英伟达', symbols: ['105.NVDA'], aliases: ['英伟达'], tickers: ['NVDA'] },
  { name: '特斯拉', symbols: ['105.TSLA'], aliases: [{ key: '特斯拉', rejectAfter: /^线圈/ }], tickers: ['TSLA'] },
  { name: '亚马逊', symbols: ['105.AMZN'], aliases: [{ key: '亚马逊', rejectAfter: /^(雨林|流域|森林|部落|生态|河)/ }], tickers: ['AMZN'] },
  { name: '谷歌', symbols: ['105.GOOGL'], aliases: ['谷歌', 'Google'], tickers: ['GOOGL', 'GOOG'] },
  {
    name: 'Meta',
    symbols: ['105.META'],
    aliases: [{ key: 'Meta', rejectAfter: /^(verse|data|分析|元分析)/ }, '脸书', 'Facebook'],
    tickers: ['META'],
  },
  { name: '奈飞', symbols: ['105.NFLX'], aliases: ['奈飞', '网飞'], tickers: ['NFLX'] },
  { name: '英特尔', symbols: ['105.INTC'], aliases: ['英特尔'], tickers: ['INTC'] },
  { name: '高通', symbols: ['105.QCOM'], aliases: [{ key: '高通', rejectAfter: /^量/ }], tickers: ['QCOM'] },
  { name: '博通', symbols: ['105.AVGO'], aliases: [{ key: '博通', rejectAfter: /^股份/ }], tickers: ['AVGO'] },
  { name: '台积电', symbols: ['106.TSM'], aliases: ['台积电'], tickers: ['TSM'] },
  { name: '美光', symbols: ['105.MU'], aliases: ['美光科技', '美光'], tickers: ['MU'] },
  {
    name: '甲骨文',
    symbols: ['106.ORCL'],
    aliases: [
      {
        key: '甲骨文',
        rejectAfter: /^(字|卜辞|考古|遗址|发现|研究|出土|文保)/,
        rejectNear: /殷墟|卜辞/,
      },
    ],
    tickers: ['ORCL'],
  },
  { name: '波音', symbols: ['106.BA'], aliases: ['波音'] },
  { name: '可口可乐', symbols: ['106.KO'], aliases: ['可口可乐'] },
  { name: '麦当劳', symbols: ['106.MCD'], aliases: ['麦当劳'], tickers: ['MCD'] },
  { name: '迪士尼', symbols: ['106.DIS'], aliases: ['迪士尼'], tickers: ['DIS'] },
  { name: '摩根大通', symbols: ['106.JPM'], aliases: ['摩根大通', '小摩'], tickers: ['JPM'] },
  { name: '高盛', symbols: ['106.GS'], aliases: ['高盛'] },
  { name: '花旗', symbols: ['106.C'], aliases: ['花旗集团', { key: '花旗', rejectAfter: /^参/ }] },
  {
    name: '美国银行',
    symbols: ['106.BAC'],
    aliases: [
      {
        key: '美国银行',
        rejectAfter: /^(业|体系|监管|家协会|股)/,
      },
    ],
    tickers: ['BAC'],
  },
  { name: '拼多多', symbols: ['105.PDD'], aliases: ['拼多多'], tickers: ['PDD'] },
  { name: '阿斯麦', symbols: ['105.ASML'], aliases: ['阿斯麦'], tickers: ['ASML'] },
  { name: '超威半导体', symbols: ['105.AMD'], aliases: ['超威半导体'], tickers: ['AMD'] },
  { name: '诺和诺德', symbols: ['106.NVO'], aliases: ['诺和诺德'], tickers: ['NVO'] },
  { name: '礼来', symbols: ['106.LLY'], aliases: ['礼来'], tickers: ['LLY'] },
  { name: '辉瑞', symbols: ['106.PFE'], aliases: ['辉瑞'], tickers: ['PFE'] },
  { name: '强生', symbols: ['106.JNJ'], aliases: [{ key: '强生', rejectAfter: /^控股/, rejectBefore: /九$/ }], tickers: ['JNJ'] },
  { name: '埃克森美孚', symbols: ['106.XOM'], aliases: ['埃克森美孚'], tickers: ['XOM'] },
  { name: '雪佛龙', symbols: ['106.CVX'], aliases: ['雪佛龙'], tickers: ['CVX'] },
  { name: '通用汽车', symbols: ['106.GM'], aliases: ['通用汽车'] },
  { name: '思科', symbols: ['105.CSCO'], aliases: [{ key: '思科', rejectBefore: /海$/ }], tickers: ['CSCO'] },
  { name: 'IBM', symbols: ['106.IBM'], aliases: ['IBM'], tickers: ['IBM'] },
];

const ENTITIES = [...CORE_ENTITIES, ...EXTRA_ENTITIES];

const BY_SYMBOL = new Map();
for (const entity of ENTITIES) {
  for (const symbol of entity.symbols) BY_SYMBOL.set(symbol, { code: symbol, name: entity.name });
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function windowOf(text, start, end) {
  return text.slice(Math.max(0, start - WINDOW), Math.min(text.length, end + WINDOW));
}

function passesGuard(mention, text) {
  const ctx = windowOf(text, mention.start, mention.end);
  const after = text.slice(mention.end, mention.end + 12);
  const before = text.slice(Math.max(0, mention.start - 8), mention.start);
  const guards = [mention.entity, mention.alias].filter(Boolean);
  for (const g of guards) {
    if (g.rejectNear && g.rejectNear.test(ctx)) return false;
    if (g.requireNear && !g.requireNear.test(ctx)) return false;
    if (g.rejectAfter && g.rejectAfter.test(after)) return false;
    if (g.rejectBefore && g.rejectBefore.test(before)) return false;
  }
  return true;
}

function aliasMentions(text, entity) {
  const out = [];
  for (const raw of entity.aliases || []) {
    const alias = typeof raw === 'string' ? { key: raw } : raw;
    if (!alias.key) continue;
    let from = 0;
    while (from <= text.length - alias.key.length) {
      const idx = text.indexOf(alias.key, from);
      if (idx < 0) break;
      out.push({ entity, alias, key: alias.key, start: idx, end: idx + alias.key.length });
      from = idx + Math.max(1, alias.key.length);
    }
  }
  return out;
}

function tickerMentions(text, entity) {
  const out = [];
  for (const ticker of entity.tickers || []) {
    const re = new RegExp(`(?<![A-Za-z0-9])${escapeRe(ticker)}(?![A-Za-z0-9])`, 'g');
    for (const m of text.matchAll(re)) {
      out.push({ entity, key: ticker, start: m.index, end: m.index + ticker.length });
    }
  }
  return out;
}

export function matchGlobalEntities(text) {
  const t = String(text || '');
  if (!t) return [];
  const candidates = [];
  for (const entity of ENTITIES) {
    candidates.push(...aliasMentions(t, entity), ...tickerMentions(t, entity));
  }
  candidates.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const accepted = [];
  for (const m of candidates) {
    if (accepted.some((a) => !(m.end <= a.start || m.start >= a.end))) continue;
    if (!passesGuard(m, t)) continue;
    accepted.push(m);
  }
  accepted.sort((a, b) => a.start - b.start);
  const seen = new Set();
  const out = [];
  for (const m of accepted) {
    for (const symbol of m.entity.symbols) {
      if (seen.has(symbol)) continue;
      seen.add(symbol);
      out.push({ code: symbol, name: m.entity.name, matched: m.key });
    }
  }
  return out;
}

export function isGlobalSymbol(symbol) {
  return BY_SYMBOL.has(String(symbol || ''));
}

export function globalEntityName(symbol) {
  return BY_SYMBOL.get(String(symbol || ''))?.name || '';
}

export function globalEntityCount() {
  return ENTITIES.length;
}

export function globalEntityList() {
  return ENTITIES.map((entity) => ({
    name: entity.name,
    symbols: entity.symbols.map((code) => ({ code, name: entity.name })),
  }));
}

export function globalSymbolCodes() {
  return [...BY_SYMBOL.keys()];
}
