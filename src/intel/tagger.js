import { allSecurities } from '../db.js';
import { clamp } from '../utils.js';
import { globalEntityCount, globalEntityName, isGlobalSymbol, matchGlobalEntities } from './global.js';

// 别名表或全球实体表变更时提升版本，服务启动会据此重标历史情报。
export const TAGGER_VERSION = '0.4.0';

// 常见简称 -> 代码（避免歧义的才收录）
const ALIASES = {
  茅台: '600519',
  宁王: '300750',
  宁德: '300750',
  中芯: '688981',
  招行: '600036',
  工行: '601398',
  建行: '601939',
  农行: '601288',
  中行: '601988',
  东财: '300059',
  海康: '002415',
  立讯: '002475',
  隆基: '601012',
  京东方: '000725',
  万华: '600309',
  恒瑞: '600276',
  伊利: '600887',
  美的: '000333',
  格力: '000651',
  紫金: '601899',
  三一: '600031',
  中免: '601888',
};

// 通用词不作为股票名匹配
const GENERIC_NAMES = new Set([
  '机器人', '人工智能', '大数据', '云计算', '半导体', '新能源', '光伏', '军工', '证券',
  '银行', '保险', '地产', '医药', '白酒', '消费', '电力', '煤炭', '钢铁', '有色', '化工',
  '汽车', '传媒', '环保', '物流', '港口', '机场', '高速', '券商', '芯片', '软件', '通信',
  '中国', '上海', '北京', '深圳', '海南', '云南', '西藏', '新疆', '福建', '山东', '河南',
  '河北', '湖北', '湖南', '广东', '广西', '浙江', '江苏', '安徽', '江西', '山西', '陕西',
  '甘肃', '青海', '宁夏', '辽宁', '吉林', '黑龙江', '内蒙古', '天津', '重庆', '四川', '贵州',
  '香港', '澳门', '台湾', '东方', '国际', '联合', '发展', '建设', '科技', '股份', '集团',
]);

export const SECTOR_RULES = [
  { name: '半导体', re: /半导体|芯片|集成电路|晶圆|光刻|存储芯片|先进封装|EDA|碳化硅|封测/ },
  { name: '人工智能', re: /人工智能|\bAI\b|算力|大模型|\bGPU\b|智能体|数据中心|英伟达|推理芯片/i },
  { name: '机器人', re: /机器人|人形机器人|减速器|灵巧手|伺服/ },
  { name: '新能源车', re: /新能源车|新能源汽车|电动车|锂电|动力电池|固态电池|充电桩|智能驾驶|自动驾驶|换电/ },
  { name: '光伏', re: /光伏|硅料|硅片|组件|逆变器|\bHJT\b|TOPCon|钙钛矿/i },
  { name: '储能', re: /储能|钠离子|液流电池|抽水蓄能/ },
  { name: '风电', re: /风电|海上风电|风机/ },
  { name: '白酒消费', re: /白酒|茅台|五粮液|食品饮料|免税|零售|消费/ },
  { name: '医药生物', re: /医药|创新药|\bCXO\b|医疗器械|疫苗|减肥药|GLP-1|生物医药|中药|仿制药/i },
  { name: '军工', re: /军工|国防|导弹|战机|航母|卫星|航天|无人机/ },
  { name: '券商', re: /券商|证券公司|投行|经纪业务|两融/ },
  { name: '银行', re: /银行|净息差|存款利率|信贷/ },
  { name: '保险', re: /保险|保费|险企/ },
  { name: '房地产', re: /房地产|地产|楼市|房企|房贷|保交楼|土地市场/ },
  { name: '汽车', re: /汽车|整车|车企|零部件/ },
  { name: '有色黄金', re: /黄金|白银|铜价|铝价|稀土|锂矿|有色金属|贵金属/ },
  { name: '煤炭石油', re: /煤炭|动力煤|焦煤|原油|油价|石油|天然气/ },
  { name: '电力公用', re: /电力|电价|核电|水电|火电|绿电|公用事业/ },
  { name: '传媒游戏', re: /传媒|游戏|影视|短剧|出版|广告/ },
  { name: '通信', re: /通信|\b5G\b|\b6G\b|光模块|光通信|运营商|卫星互联网/i },
  { name: '农林牧渔', re: /农业|种业|生猪|猪价|粮食|养殖/ },
  { name: '出口外贸', re: /出口|外贸|关税|跨境电商|一带一路/ },
  { name: '宏观政策', re: /政治局|国常会|央行|降准|降息|财政|国债|专项债|证监会|发改委|监管|政策/ },
];

const TAG_RULES = [
  { name: '政策', weight: 0.09, re: /国常会|政治局|证监会|央行|发改委|财政部|工信部|商务部|政策|监管|试点|补贴|减税|降准|降息|专项债/ },
  { name: '宏观', weight: 0.06, re: /\bCPI\b|\bPPI\b|\bGDP\b|\bPMI\b|社融|\bM2\b|进出口|汇率|美联储|加息|国债收益率|经济数据/i },
  { name: '业绩', weight: 0.06, re: /业绩|营收|净利润|净利|预增|预减|扭亏|亏损|财报|季报|年报|超预期|低于预期/ },
  { name: '资金', weight: 0.04, re: /主力|净流入|净流出|北向|融资余额|成交额|涨停|跌停|换手率|资金/ },
  { name: '公司', weight: 0.05, re: /中标|订单|回购|增持|减持|分红|重组|并购|收购|股权|股东|解禁|定增|可转债/ },
  { name: '风险', weight: 0.07, re: /立案|处罚|退市|违约|爆雷|警示|问询|诉讼|冻结|停产|召回|下调评级|风险提示/ },
  { name: '海外', weight: 0.04, re: /美联储|关税|制裁|出口管制|美股|纳斯达克|原油|黄金|地缘|中东|俄乌/ },
  { name: '行业', weight: 0.04, re: /扩产|涨价|降价|需求|库存|出货|产能|渗透率|订单/ },
];

const POSITIVE = [
  ['超预期', 3], ['利好', 2], ['增长', 1], ['上调', 2], ['中标', 2], ['突破', 1], ['回购', 1.5],
  ['增持', 1.5], ['分红', 1], ['创新高', 2], ['回暖', 1], ['复苏', 1], ['获批', 2], ['签订', 2],
  ['合作', 1], ['扩产', 1], ['涨价', 1], ['支持', 1], ['放宽', 1.5], ['降准', 2], ['降息', 2],
  ['减税', 2], ['补贴', 1], ['扭亏', 2], ['涨停', 2], ['净流入', 1], ['加码', 1], ['提升', 1],
  ['领先', 1], ['新高', 1.5], ['盈利', 1], ['上调评级', 2],
];
const NEGATIVE = [
  ['低于预期', 3], ['利空', 2], ['下滑', 1], ['下调', 2], ['亏损', 2], ['减持', 1.5], ['立案', 3],
  ['处罚', 2], ['退市', 3], ['违约', 3], ['爆雷', 3], ['警示', 2], ['风险', 1], ['收紧', 1],
  ['加征', 2], ['制裁', 2], ['出口管制', 2], ['暴跌', 2], ['跌停', 2], ['降价', 1], ['取消', 1],
  ['终止', 1], ['停产', 2], ['召回', 2], ['裁员', 2], ['净流出', 1], ['解禁', 1], ['问询', 1],
  ['下调评级', 2], ['违规', 2], ['承压', 1],
];

const URGENT_RE = /重磅|突发|紧急|首次|最高|暴跌|暴涨|涨停|跌停|超预期|低于预期|重大|历史新高/;

let state = {
  loadedAt: 0,
  byCode: new Map(),
  names: [],
};

export function refreshTaggerIndex() {
  const rows = allSecurities();
  const byCode = new Map();
  const names = [];
  for (const r of rows) {
    byCode.set(String(r.code), r);
    const nm = String(r.name || '').trim();
    if (nm.length >= 3 && !GENERIC_NAMES.has(nm) && !/^[A-Z0-9*]+$/i.test(nm)) {
      names.push({ key: nm, code: String(r.code), name: nm, industry: r.industry || null });
    }
  }
  for (const [alias, code] of Object.entries(ALIASES)) {
    const row = byCode.get(code);
    names.push({ key: alias, code, name: row?.name || alias, industry: row?.industry || null });
  }
  names.sort((a, b) => b.key.length - a.key.length);
  state = { loadedAt: Date.now(), byCode, names };
  return { securities: rows.length, names: names.length };
}

export function taggerStats() {
  return {
    loadedAt: state.loadedAt,
    securities: state.byCode.size,
    names: state.names.length,
    globalEntities: globalEntityCount(),
    version: TAGGER_VERSION,
  };
}

function globalCodeMentions(text) {
  const out = [];
  for (const m of text.matchAll(/(?<![A-Za-z0-9])(\d{1,3}\.[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)(?![A-Za-z0-9])/g)) {
    const code = m[1];
    if (isGlobalSymbol(code)) out.push({ code, name: globalEntityName(code) });
  }
  for (const m of text.matchAll(/(?<![\d.])(\d{5})(?!\d)/g)) {
    const code = `116.${m[1]}`;
    if (isGlobalSymbol(code)) out.push({ code, name: globalEntityName(code) });
  }
  return out;
}

export function resolveSymbol(text) {
  const t = String(text || '');
  const codeMatch = t.match(/(?<!\d)((?:60|68|00|30|43|83|87|92|51|56|58|15|16|18)\d{4})(?!\d)/g) || [];
  const out = [];
  for (const code of codeMatch) {
    if (state.byCode.has(code) || /^(60|68|00|30|51|15|58|56)/.test(code)) {
      out.push({ code, name: state.byCode.get(code)?.name || '' });
    }
  }
  for (const item of state.names) {
    if (t.includes(item.key)) out.push({ code: item.code, name: item.name });
  }
  out.push(...matchGlobalEntities(t).map((s) => ({ code: s.code, name: s.name })));
  out.push(...globalCodeMentions(t));
  const seen = new Set();
  return out.filter((s) => (seen.has(s.code) ? false : (seen.add(s.code), true))).slice(0, 8);
}

export function matchSectors(text) {
  return SECTOR_RULES.filter((r) => r.re.test(text)).map((r) => r.name).slice(0, 6);
}

export function matchTags(text) {
  const tags = [];
  let weight = 0;
  for (const r of TAG_RULES) {
    if (r.re.test(text)) {
      tags.push(r.name);
      weight += r.weight;
    }
  }
  return { tags, weight };
}

export function sentimentOf(text) {
  let pos = 0;
  let neg = 0;
  for (const [word, w] of POSITIVE) if (text.includes(word)) pos += w;
  for (const [word, w] of NEGATIVE) if (text.includes(word)) neg += w;
  const score = (pos - neg) / Math.max(3, pos + neg);
  return { score: clamp(score, -1, 1), pos, neg };
}

export function dedupeKey(title) {
  return String(title || '')
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .slice(0, 42);
}

export function tagIntel(item, ctx = {}) {
  const title = String(item.title || '');
  const body = String(item.body || '');
  const text = `${title} ${body}`.slice(0, 1200);
  const symbols = [...(item.symbols || []), ...resolveSymbol(text)];
  const seen = new Set();
  const uniqSymbols = symbols.filter((s) => (seen.has(s.code) ? false : (seen.add(s.code), true))).slice(0, 8);
  const sectors = [...new Set([...(item.sectors || []), ...matchSectors(text)])].slice(0, 6);
  const { tags, weight: tagWeight } = matchTags(text);
  const senti = sentimentOf(text);
  let importance = 0.3;
  if (item.kind === 'announcement') importance += 0.12;
  else if (item.kind === 'report') importance += 0.08;
  else if (item.kind === 'live') importance += 0.05;
  else importance += 0.06;
  importance += Math.min(0.2, tagWeight);
  importance += Math.abs(senti.score) * 0.12;
  if (title.match(URGENT_RE)) importance += 0.08;
  const watch = ctx.watchCodes || new Set();
  const holding = ctx.holdingCodes || new Set();
  if (uniqSymbols.some((s) => holding.has(s.code))) importance += 0.18;
  else if (uniqSymbols.some((s) => watch.has(s.code))) importance += 0.12;
  return {
    ...item,
    symbols: uniqSymbols,
    sectors,
    tags,
    sentiment: senti.score,
    importance: clamp(importance, 0.05, 0.99),
    dedupe_key: item.dedupe_key || dedupeKey(title),
  };
}

export function classifySentiment(score) {
  if (score >= 0.25) return '偏多';
  if (score <= -0.25) return '偏空';
  return '中性';
}
