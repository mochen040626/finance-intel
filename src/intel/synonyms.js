import { matchSectors, SECTOR_RULES } from './tagger.js';

// 查询扩展词表：只用于检索扩展，不改变情报打标结果。
export const SYNONYM_GROUPS = [
  ['半导体', '芯片', '集成电路', '晶圆', '光刻', '封测', '存储芯片', '先进封装'],
  ['人工智能', 'AI', '大模型', '算力', 'GPU', '智能体', '推理芯片', '数据中心'],
  ['新能源车', '新能源汽车', '电动车', '锂电', '动力电池', '固态电池', '充电桩', '智能驾驶'],
  ['光伏', '硅料', '硅片', '组件', '逆变器', 'HJT', 'TOPCon', '钙钛矿'],
  ['储能', '钠离子', '液流电池', '抽水蓄能'],
  ['房地产', '地产', '楼市', '房企', '房贷', '保交楼', '土地市场'],
  ['黄金', '金价', '贵金属', 'COMEX', '白银'],
  ['原油', '油价', '石油', 'OPEC', '布伦特', 'WTI'],
  ['机器人', '人形机器人', '减速器', '灵巧手', '伺服'],
  ['美联储', 'FOMC', '加息', '降息', '利率决议', '鲍威尔'],
  ['医药', '创新药', 'CXO', '医疗器械', '疫苗', '减肥药', 'GLP-1'],
  ['军工', '国防', '导弹', '战机', '航母', '卫星', '航天', '无人机'],
  ['腾讯', '腾讯控股'],
  ['阿里巴巴', '阿里', 'BABA'],
  ['英伟达', 'NVIDIA', 'NVDA', '黄仁勋'],
  ['比亚迪', 'BYD'],
  ['苹果', 'Apple', 'AAPL'],
  ['特斯拉', 'Tesla', 'TSLA'],
  ['微软', 'Microsoft', 'MSFT'],
  ['亚马逊', 'Amazon', 'AMZN'],
  ['美团', '美团-W'],
  ['小米', '小米集团'],
  ['京东', '京东集团'],
  ['网易', 'NetEase', 'NTES'],
  ['百度', 'Baidu', 'BIDU'],
];

function literalTermsOfRule(rule) {
  return String(rule.re.source)
    .split('|')
    .map((x) => x.replace(/\\b|\\B|\(\?:|\(\?<?[=!]|\)/g, '').trim())
    .filter((x) => /^[\u4e00-\u9fa5A-Za-z0-9+.-]{2,}$/.test(x));
}

/**
 * 把查询扩展为检索词：原词 + 同义词组 + 命中板块的规则词。
 * 返回的 terms 仍会交给 tokenize 处理，不直接作为 BM25 词元。
 */
export function expandQuery(query) {
  const q = String(query || '').trim();
  const terms = new Set(q ? [q] : []);
  const groups = new Set();
  const lower = q.toLowerCase();
  for (const group of SYNONYM_GROUPS) {
    if (group.some((term) => lower.length >= 1 && lower.includes(String(term).toLowerCase()))) {
      groups.add(group[0]);
      for (const term of group) terms.add(term);
    }
  }
  const sectors = matchSectors(q);
  for (const name of sectors) {
    terms.add(name);
    const rule = SECTOR_RULES.find((r) => r.name === name);
    if (rule) for (const term of literalTermsOfRule(rule)) terms.add(term);
  }
  return { terms: [...terms], sectors, groups: [...groups] };
}
