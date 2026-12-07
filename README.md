# 理财情报助手 finance-intel

本地运行的 A 股 / 港股 / 美股理财情报与研究系统：**自主采集信息 → 持续整理情报 → 公告全文解析 → 证据链/证据图谱 → 行情与技术分析 → 多组合持仓与收益 → 提醒/简报 → 自然语言/Web/CLI/MCP 查询**。

零第三方依赖，只需要 Node.js；数据落在本地 SQLite，Web 控制台、命令行和 MCP 客户端都可使用。

当前版本：**0.7.0**（2026-11-17）。

> 任意 AI Agent 接手：先读 [AGENTS.md](AGENTS.md)（Claude Code 读 [CLAUDE.md](CLAUDE.md)）。其中包含无头启动/停止、CLI/MCP/HTTP 入口、了解信息与设置提醒的标准流程，以及“服务关闭时用 alerts-tick/计划任务兜底”的说明。

> 本项目只做公开信息整理与研究辅助，不构成投资建议，不执行任何交易下单。市场有风险，决策需自行判断。

![概览](docs/assets/overview.png)

## 目录

- [快速开始](#快速开始)
- [功能](#功能)
- [架构与数据流](#架构与数据流)
- [情报口径](#情报口径)
- [公告全文解析](#公告全文解析)
- [证据链与证据图谱](#证据链与证据图谱)
- [分析口径](#分析口径)
- [组合账本、收益与风险](#组合账本收益与风险)
- [自然语言查询](#自然语言查询)
- [MCP 工具](#mcp-工具)
- [HTTP API](#http-api)
- [PWA、通知与离线](#pwa通知与离线)
- [定时任务](#定时任务)
- [配置](#配置)
- [测试与验证](#测试与验证)
- [已知限制与后续方向](#已知限制与后续方向)
- [参考项目](#参考项目)

## 快速开始

要求：

- Node.js **22.5+**（使用内置 `node:sqlite`；推荐 Node 24）
- 可访问东方财富、新浪财经、同花顺等公开接口
- 不需要 `npm install`，没有第三方包

```bash
cd D:\gupiao\finance-intel
npm start
```

打开 <http://127.0.0.1:8787>。

首次启动会自动：

1. 拉取沪深 A 股证券主数据（约 5500 只，分页限速）；
2. 采集新闻、7×24 快讯、公告、研报；
3. 计算市场快照与风向；
4. 写入 5 个示例自选（可在自选页删除，删除后不会再次自动添加）；
5. 之后按定时任务持续更新。

默认只监听 `127.0.0.1`。如需局域网访问，在 `.env` 中设置 `HOST=0.0.0.0`；本服务没有鉴权，不要直接暴露到公网。

### 命令行

```bash
npm run cli -- ask "今天市场怎么样"
npm run cli -- ask "分析一下宁德时代"
npm run cli -- quote 600519
npm run cli -- quote 00700
npm run cli -- intel 600519
npm run cli -- market --refresh
npm run cli -- brief
npm run cli -- portfolio
npm run cli -- watch
npm run cli -- collect
npm run cli -- retag
npm run cli -- help
```

`--json` 可输出原始结构，便于接入其他脚本。

## 功能

| 模块 | 能力 |
|---|---|
| 行情 | A 股 / ETF / 指数 / 港股 / 美股实时行情、日/周/月/分钟 K 线、搜索 |
| 情报 | 东财新闻、财联社电报、新浪 7×24、同花顺快讯、A 股公告、SEC/港交所公告、券商研报；去重、A 股与 127 家港美股常见公司实体识别、板块归类、情绪与重要度打分 |
| 公告解析 | SEC HTML 财报科目、MD&A、分部表、指引表与风险段落；XBRL 官方数据兜底；港交所 HTML 解析 + Windows PDF OCR（近似文本、不抽数字）；每条可追溯原文 |
| 证据链 | 中文 BM25 + 同义词/板块扩展 + 时间衰减混合重排；关键事件、按日时间线、来源引用、覆盖区间、情报→标的→板块→事件图谱 |
| 市场 | 指数、涨跌家数、涨跌停家数、板块资金流；资金流限流时自动降级为行业涨跌 |
| 分析 | MA/MACD/RSI/KDJ/BOLL/ATR、技术评分、支撑/压力/止损参考、综合研判、置信度 |
| 持仓 | 多组合账本、平均成本、已实现/浮动盈亏、现金流水、多币种折算、行业与标的集中度、风险提示 |
| 收益 | TWR 时间加权、MWR/XIRR 资金加权、历史汇率、期末权益、组合权益曲线；缺现金流水时显式降级 |
| 组合风险 | 年化波动、最大回撤、夏普、合成基准 Beta（沪深300/恒生指数/标普500 按市场市值加权）、相关性矩阵、分散度、再平衡提示 |
| 再平衡 | 按目标权重或等权生成买卖清单，A 股按 100 股取整；只生成建议、不执行交易 |
| 提醒 | 价格突破/跌破、涨幅/跌幅阈值；一次性触发、可重新启用、浏览器通知；可选 Web Push（VAPID） |
| 简报 | 每日自动简报：市场风向、重要情报、自选机会、持仓风险与组合风险 |
| 回测 | 技术评分策略历史验证：次日开盘成交、止损、最长持有期、对比买入持有 |
| 问答 | 中文自然语言路由，支持查行情/看情报/诊断持仓/记账/设提醒/回测/生成简报；可选 LLM 只读工具调用与事实守卫 |
| MCP | 默认 15 个只读工具；`MCP_WRITE=1` 时增加 3 个两步确认写工具与审计 |
| PWA | 可安装到桌面/手机；静态壳与离线页缓存，行情与情报不缓存；可选 Web Push（VAPID）；390px 无横向溢出 |

![情报流](docs/assets/watch.png)

## 架构与数据流

```
公开数据源
  ├─ 东方财富：行情 / K线 / 新闻 / 公告 / 研报 / 板块 / 港股 / 美股
  ├─ 财联社：7×24 电报
  ├─ SEC EDGAR：美股 10-K / 10-Q / 8-K / 20-F / 6-K 等；XBRL companyfacts 兜底
  ├─ 港交所披露易：港股公告
  ├─ 新浪财经：7×24 快讯 / 行业板块 / 证券列表兜底
  ├─ 同花顺：快讯
  └─ 东财涨跌停池 / 离岸人民币汇率 / 恒生指数 / 标普500
          │
          ▼
   采集与调度 ingest/
   去重 · 实体识别 · 板块归类 · 情绪/重要度
          │
          ├──────────────► 公告全文解析 intel/filing-parse.js
          │                 SEC HTML 财报科目/风险段落/指引 → XBRL 兜底
          │                 港交所 HTML / PDF OCR（Windows 近似文本）
          ▼
     SQLite (data/finance.db)
     intel / securities / quotes / klines / trades / cash_flows / portfolios
     filing_docs / fx_history / push_subscriptions / audit_log
          │
   ┌──────┴────────┬──────────────┐
   ▼               ▼              ▼
自然语言路由     REST / Web UI    MCP Server
query/ask.js     api/routes.js    src/mcp.js
   │
   ▼
 分析管道 analysis/
 指标 → 技术评分 → 市场风向 → 综合研判
     ↑                        ↑
   K线缓存                 组合账本 + 现金流水 + 多币种 + TWR/MWR
          │
          ▼
    证据链 intel/evidence.js
    BM25 基线 + 同义词/板块/时间重排 → 证据图谱
```

目录：

```
finance-intel/
├─ src/
│  ├─ server.js              HTTP 服务与静态页面
│  ├─ cli.js                 命令行
│  ├─ mcp.js                 零依赖 MCP stdio Server（默认只读，可选写工具）
│  ├─ config.js              配置与 .env
│  ├─ db.js                  SQLite 表结构与迁移
│  ├─ services.js            行情/K线缓存
│  ├─ symbols.js             A股/港股/美股/指数标的统一
│  ├─ sources/               东财、财联社、SEC、港交所、XBRL、新浪、同花顺数据适配
│  ├─ ingest/                采集、调度、公告入库
│  ├─ intel/                 实体识别、打分、检索、证据图谱、公告解析
│  ├─ analysis/              指标、信号、市场、研判、组合、账本、收益、风险、汇率、提醒、简报、回测
│  ├─ push/                  Web Push VAPID + RFC8291 加密与订阅
│  ├─ query/                 中文意图路由、可选 LLM、只读工具调用、事实守卫
│  └─ api/                   REST 路由
├─ public/                   单页控制台、PWA manifest/Service Worker/离线页
├─ scripts/
│  ├─ smoke.js               真实接口冒烟（会清理测试数据）
│  ├─ mcp-smoke.js           MCP stdio 只读协议冒烟
│  ├─ mcp-write-smoke.js     MCP 写工具两步确认/审计冒烟（临时数据目录）
│  ├─ ui-smoke.js            无头 Edge + CDP 交互测试（含 390px）
│  ├─ entity-sync.js         港美股实体候选核对（东财 + SEC）
│  ├─ filings-sync.js        强制补采 SEC/港交所公告并批量解析
│  ├─ make-eval-fixture.js   从真实情报生成检索评估集
│  ├─ eval-retrieval.js      BM25 vs 混合重排召回/MRR 对比
│  ├─ eval-llm.js            意图/事实一致性离线评估
│  └─ vapid-keys.js          生成 VAPID 密钥（只打印，不改 .env）
├─ tests/                    100 项离线单测 + 真实快照评估集
│  └─ fixtures/              retrieval-eval.json / llm-eval.json
├─ docs/assets/              界面截图
├─ AGENTS.md                 任意 AI Agent 工作区入口（启动/使用/提醒流程）
├─ CLAUDE.md                 Claude Code 入口（指向 AGENTS.md）
└─ data/                     SQLite 与运行时文件（不入包）
```

## 情报口径

### 数据源

| 来源 | 内容 | 频率 |
|---|---|---|
| 东财新闻 `getNewsByColumns` | 财经要闻 | 15 分钟 |
| 财联社电报 `get_roll_list` | 7×24 电报 | 15 分钟 |
| 新浪 7×24 `zhibo` | 快讯 | 15 分钟 |
| 同花顺快讯 | 快讯 | 15 分钟 |
| 东财公告 `security/ann` | A 股全市场最新公告 + 自选/持仓公告 | 15 分钟 |
| SEC EDGAR `submissions` | 美股 10-K/10-Q/8-K/20-F/6-K 等 | 6 小时 |
| SEC 公告原文 `Archives` | 10-K/10-Q/20-F 财报科目、风险段落、指引抽取 | 每 30 分钟最多 3 篇 |
| SEC XBRL `companyfacts` | 上述原文不可达时按 accession 兜底财报科目 | 按需 |
| 港交所披露易 `titleSearch` | 港股公告；HTML 解析；PDF 在 Windows 下 OCR（近似文本） | 6 小时 |
| 东财研报 `report/list` | 近 30 日券商研报 | 15 分钟 |
| 东财板块 `clist` | 行业/概念主力资金 | 10 分钟 |
| 指数涨跌家数 + 涨跌停池 | 市场宽度 | 10 分钟 |
| 新浪行业 `newSinaHy` | 资金流限流时的行业涨跌降级 | 10 分钟 |
| 东财全球行情 | 港股、美股 | 按需/缓存 |
| 离岸人民币汇率 | USD/CNH、HKD/CNH 当前与日线历史 | 1 小时缓存 / 历史入库 |
| 全球指数 | 恒生指数 `100.HSI`、标普500 `100.SPX`、沪深300 `1.000300` | 按需/缓存 |

> 财联社电报使用网页端公开的请求签名（`MD5(SHA1(排序查询串))`，无密钥），单页上限 50 条；接口失败时不影响其他来源。港美股新闻与 A 股共用公开财经信息流，个股打标依赖全球实体表，不抓取交易所英文公告。

### 处理规则

- **去重**：来源 ID 唯一；标题归一化后 3 天内跨来源去重。SEC 公告用 accessionNumber、港交所公告用 NEWS_ID 作为唯一去重键，避免同一表单多次披露被合并。
- **实体识别**：A 股以 5500+ 证券主数据、常见简称、6 位代码为基础；港美股使用 **127 家**静态全球实体表（腾讯、阿里、美团、中国移动、苹果、微软、英伟达、特斯拉、台积电、超微电脑、GE航空航天等），同时识别中文名、英文 ticker 与显式代码；过滤通用词；每条最多保留 8 个标的。
- **全球实体消歧**：双重上市公司同时写入两地代码（如阿里巴巴 `106.BABA` 与 `116.09988`），首个代码为查询主代码；「苹果期货」「小米粥」「阿里地区」「京东方」「海思科」「甲骨文卜辞」等词义按紧邻前后缀与上下文排除，避免误标。
- **历史重标**：别名表或全球实体表升级后提升 `TAGGER_VERSION`；服务启动时自动重标历史情报，也可手动执行 `npm run cli -- retag`。
- **板块归类**：半导体、AI、机器人、新能源车、光伏、储能、医药、军工、券商、地产、有色、煤炭、通信等规则。
- **情绪**：正负词典加权，输出 `[-1, 1]`；标记偏多/中性/偏空。
- **重要度**：来源权重 + 标签权重 + 情绪强度 + 标题急迫词 + 自选/持仓加权，输出 `[0, 1]`。
- **排序**：重要度 74% + 时间衰减 26%。

### 容错

- 东财 `clist` 有单页 100 条上限和频率限制：证券主数据分页拉取并限速；失败时保留旧主数据并退避 6 小时，首次安装则用新浪列表兜底。
- 板块资金流被限流时，保留上次成功快照；没有快照则自动展示新浪行业涨跌，并在界面标注。
- 行情/K 线有本地缓存；接口失败时回退过期缓存，不阻断页面。

## 公告全文解析

`src/intel/filing-parse.js` + `src/intel/filings-store.js` 对 SEC 与港交所公告做可追溯解析，**只抽取原文中存在的字段，不合成数字**。

### SEC EDGAR

- 支持 HTML 原文的 10-K / 10-Q / 20-F / 40-F：解析 HTML 表格，按行标签抽取收入、毛利、经营利润、净利润、归母净利润、稀释 EPS、总资产、总负债、现金及现金等价物、经营现金流。
- 自动识别表内规模（thousands / millions / billions）与币种（USD / CNY / HKD / TWD / EUR 等）；EPS 不做规模放大。
- **MD&A / OFR**：抽取 Item 7 / Item 2 / Item 5 或正文里的 `This Management's Discussion and Analysis...` 段落（最多 5000 字符），并记录原文长度与是否截断。
- **分部表与指引表**：保留含 segment / reportable segments / 分部 的表格原始行，以及 guidance / outlook / 指引 / 展望 附近的表格行；只做原始行摘录，不换算、不推断。
- 抽取 `Risk Factors` 风险段落（截断 2400 字符，保留原文）与含数字的 guidance/outlook 句子；8-K/6-K 抽取 Item 条目与事件类型。
- **EPS 约束**：只接受 per-share 分段；`Diluted earnings per share:` 无同行数字时，前瞻取该 EPS 段内的 Net income 行；`Shares used in per share calculations` 下的 Basic/Diluted 股数不会被当成 EPS。
- 每个结果保留原文链接、form、accessionNumber、表内行标签与原始列，详情页可直接跳转原文。
- **原文不可达时**（SEC Archives 403/超时）自动回退到 `data.sec.gov/api/xbrl/companyfacts`，严格按 accession 匹配，只取官方 XBRL 数字；结果标记 `source: sec-xbrl`，不冒充全文解析，也不提供 MD&A/分部表。
- 真实验证：MCD 10-Q 通过 HTML 抽取到 Total revenues 7,157,000,000 USD 等科目、MD&A 约 8.7 万字符、3 张分部表与 1 张指引表；MRK/CAT 10-Q 的 MD&A 分别约 9.0 万 / 10.4 万字符；QCOM 10-K 在 HTML 403 时由 XBRL 兜底，EPS 12.70 USD（不再把 1,073 百万股当成 EPS）。

### 港交所披露易

- HTML 公告：抽取中文/繁体财报科目（收入、毛利、经营溢利、纯利、股东应占溢利、每股盈利、总资产、总负债、现金），识别千港元/百万港元等规模与币种。
- 公告标题分类：业绩公告、年报、中报、季报、月报表、再融资、回购、人事变动、股东大会、重大交易、业绩预告。
- 从标题解析报告期（如“截至二零二六年六月三十日止六个月”），写入结构化 `period`。
- **PDF 公告**：Windows 下用系统自带 `Windows.Data.Pdf` 渲染 + `Windows.Media.Ocr` 识别，**零 npm 依赖**；默认读取前 8 页（`FILING_PDF_OCR_PAGES` 可调），保存清洗后的 OCR 文本、摘要、公告分类与报告期，状态为 `parsed`，`source: hkex-pdf-ocr`。
- PDF OCR 是**近似文本**：结果带 `ocr.approximate:true` 和明确警告，**不抽取结构化财务数字**，金额/科目必须核对原文 PDF；非 Windows 平台或系统无 OCR 语言包时显式降级为 `unsupported`，保留原文链接与标题分类。
- 真实验证：泡泡玛特 7 页回购公告 OCR 耗时约 10 秒，识别 4,442 字符，分类为「回购」。

### 调度与入口

- 调度器每 30 分钟解析最多 3 篇未解析公告；也可按标的按需解析。PDF OCR 每页约 1-2 秒，单篇默认最多 8 页。
- 指标口径：`GET /api/filings?symbol=105.AAPL`、`GET /api/filing/:id`、`POST /api/filings/parse`；MCP `get_filings`；详情页「公告全文解析」面板。
- 当前本地已解析 **451 篇**（SEC HTML/XBRL 160 篇、港交所 291 篇；其中港交所 PDF OCR 281 篇、带 MD&A 10 篇）；206 篇显式降级（190 篇 SEC 8-K/6-K 因网络 403 仅保留提交元数据、14 篇港交所 PDF、2 篇港交所 HTML），5 篇失败（SEC 网络受限）；待解析 0 篇。

## 证据链与证据图谱

`src/intel/evidence.js` 为每条情报建立可追溯的证据：

- **检索**：中文二元词 + 英文/数字词元，BM25 标题权重 2 倍；线上默认使用混合重排：
  - 原查询 BM25 为主分；
  - 同义词组（芯片/半导体/晶圆、AI/大模型/算力、金价/黄金、油价/原油等）扩展得分为辅，权重 0.35；
  - 命中板块时扩展板块词；
  - 叠加时间衰减（半衰期 21 天）与重要度权重。
- **离线评估**：`tests/fixtures/retrieval-eval.json` 为 253 篇真实情报快照、14 个查询；`npm run eval:retrieval` 对比结果：Recall@10 **50.5% → 70.3%**，MRR **1.000 → 1.000**，增强 nDCG **0.983**。评估集与脚本可复现，不凭主观判断。
- **证据链**：按标的聚合近 30 日情报，计算加权情绪、偏多/偏空/中性数量、覆盖区间、关键事件和按日时间线。港美股常见公司同样可通过 `116.00700`、`105.NVDA` 等统一标的查询，SEC/港交所公告也进入同一证据链。
- **证据图谱**：把 `情报 → 标的 / 板块 / 事件` 建成节点与边，按事件类型（业绩、政策、宏观、资金、风险、并购回购、产品技术等）聚合关键事件链；详情页展示事件链与板块节点，MCP/API 返回 `graph.nodes / graph.edges / graph.eventChains`。
- **来源引用**：保留标题、媒体、发布时间和原文链接，详情页与问答都会展示。
- **用途**：个股详情页的证据面板、问答中的「关键情报」、研判理由中的来源；LLM 只做解读，不允许编造来源。

![证据链](docs/assets/evidence.png)

## 分析口径

### 技术评分（0-100）

| 维度 | 满分 | 观察点 |
|---|---|---|
| 趋势 | 40 | 价格与 5/10/20/60 日线关系、20 日线斜率 |
| 动量 | 30 | MACD、RSI、KDJ |
| 量能 | 15 | 5 日均量 / 20 日均量 |
| 位置 | 15 | 距 20 日高点、布林带位置 |

评分只描述当前技术状态，不代表未来收益。

### 综合研判

```
综合分 = 技术 55% + 情报 25% + 市场风向 20%
```

- 结合持仓状态给出参考动作：关注/持有/减仓/回避/等待。
- 输出支撑、压力、止损参考（20 日线下方 3% 或 2 倍 ATR 的较近者）。
- 输出失效条件、风险项与置信度；港美股的市场因子按中性 50 处理并明确标注。
- 市场防守区间会压制新建仓建议；短线涨幅过大时不建议追高。

### 回测

- 使用日线，信号在收盘后计算，**次日开盘成交**。
- 默认：评分 ≥62 买入、≤42 卖出、8% 止损、最长持有 60 日。
- 初始资金 100 万元，按 100 股整数倍下单；不含交易成本与滑点。
- 回测用于验证规则，不构成收益承诺。

![详情](docs/assets/detail.png)

## 组合账本、收益与风险

### 多组合与交易

- `portfolios` 表保存组合，默认组合 `#1`；交易带 `portfolioId`，可在 Web「持仓管理」页切换或新建组合。
- 平均成本法；买入手续费计入成本，卖出手续费计入已实现盈亏。
- 输出浮动盈亏、已实现盈亏、今日盈亏、权重、行业集中度。
- 规则提示：单标的 >35%、单行业 >50%、前三大 >70%、浮亏 >10% 等。

### 现金账户

- `cash_flows`：正数为入金，负数为出金；支持 CNY / USD / HKD。
- 现金余额 = 入金 − 出金 − 买入金额 − 买入手续费 + 卖出金额 − 卖出手续费；按币种分别计算，再按汇率折算为 CNY。
- 未记录入金/出金而存在买入时，现金会显示为负，并明确提示「现金账户不完整」；此时 MWR 不可用。
- Web 持仓页可直接记录/删除资金流水。

### 多币种与历史汇率

- A 股按 CNY；港股按 HKD；美股按 USD；组合合计统一折算为 CNY。
- 当前汇率使用东财 **USD/CNH、HKD/CNH**，缓存 1 小时；缺汇率时明确告警并把对应持仓/现金排除在折算合计之外。
- 历史汇率：`fx_history` 保存 `133.USDCNH`、`133.HKDCNH` 日线，TWR/MWR、资金流水折算与基准区间优先使用交易日历史汇率；缺失时回退当前汇率并标注。
- 持仓成本与市值合计仍按**当前汇率**折算；收益序列使用历史汇率。两种口径不同，页面与文档均明确说明，不把当前汇率结果冒充历史收益。
- 相关性基于本币收益，未含汇率变动。

### TWR / MWR

- **TWR（时间加权）**：按日估值组合权益 `V_t`，外部现金流 `F_t` 只含入金/出金（不含买卖），日收益 `r_t = (V_t − F_t) / V_{t−1} − 1`，再连乘；输出区间收益、年化与日样本数。权益出现非正值时显式不可用。
- **MWR（资金加权 / XIRR）**：现金流按投资者视角，入金为负、出金与期末权益为正，按实际天数/365 折现求根；没有入金/出金时不可用，不用买卖记录伪造现金流。
- 组合权益 = 持仓市值（历史汇率折算）+ 现金余额（历史汇率折算）；估值日期不足 20 天时不可用。
- Web 持仓页展示 TWR、年化、MWR、期末权益与现金；组合权益曲线使用同一套估值。

### 组合风险与合成基准

- 取共同交易日收益序列，按市值权重合成组合净值。
- 指标：年化波动、年化收益、夏普、最大回撤、HHI、有效持仓数、分散度评分。
- 相关性：两两 Pearson 相关系数，列出最高相关持仓对。
- **合成基准**：按持仓市场市值加权：
  - A 股 → 沪深300 `1.000300`
  - 港股 → 恒生指数 `100.HSI`
  - 美股 → 标普500 `100.SPX`
  - 单一市场时即该市场基准；混合市场时合成基准收益 = Σ(市场权重 × 基准日收益)。缺失某个市场基准时剔除并重新归一化，同时告警；Beta/相关性相对合成基准计算。
  - 默认使用**当前**持仓市值权重；`GET /api/portfolio/performance?...&benchmark=historical`（Web 持仓页「历史权重基准」开关）改为按每个交易日的持仓市值权重合成，权重缺失的日期回退当前权重并计数告警。
- 再平衡提示：单一标的/行业集中、相关性过高、分散度不足、波动率过高。

### 再平衡交易清单

- `POST /api/portfolio/rebalance`，支持：
  - `mode:"explicit"` 显式目标权重（百分数）；
  - `mode:"equal"` 持仓等权；
  - `mode:"riskParity"` 简易风险平价：按 160 日年化波动率的倒数分配目标权重，未考虑相关性，不是完整风险贡献优化；
  - `mode:"sectorNeutral"` 行业中性：行业之间等权，行业内部按给定目标权重归一化；无目标权重时组内等权。
- **约束**：`maxWeightPct` 单票上限、`maxIndustryWeightPct` 行业上限；超限部分优先分给未超限标的，分不完的部分保留为现金并显式告警。
- **交易成本估算**：`fees:{buyBps,sellBps,sellTaxBps,minFeeCny}`；按 A/H/US 市场分别乘费率并应用最低费用，卖出可叠加税费；`cashAfterCny` 已扣除估算费用。默认不填费率，即不估算费用，**不内置会变化的券商佣金/印花税默认值**。
- 按组合权益计算目标市值与差额，生成买入/卖出/持有清单；A 股按 100 股整数倍，港股/美股按 1 股估算（未接入每手股数，需人工调整）。
- 先列卖出再列买入；买入金额（含费用）超过「现金 + 卖出净回款」时告警；**只生成建议，不执行交易**。
- Web 持仓页可直接输入 `600519:40,510300:30,现金:30`，并选择模式、单票/行业上限、费率 bps、卖出税费 bps 与最低费用。

### 降级规则

- 无持仓且无现金流水：收益与风险不可用，返回原因。
- 现金为负且无入金：TWR 标注「未注资口径，仅供参考」，MWR 不可用。
- 历史汇率缺失：回退当前汇率并告警，不静默混用。
- 共同交易日不足、期末权益非正、基准全部缺失：对应指标返回 `available:false` 与原因，不计算假指标。

## 自然语言查询

路由以规则为主，结果可复现；未配置 LLM 也能完整使用。

| 示例 | 行为 |
|---|---|
| 茅台现在多少钱 | 实时行情 + 技术摘要 + 近 7 日情报 |
| 腾讯控股多少钱 | 港股行情 + 技术摘要（港元） |
| 英伟达最近有什么消息 | 港美股实体识别 + 证据链 + 来源引用 |
| 分析一下苹果 | 美股行情 + 技术评分 + 中性市场因子（美元） |
| 分析一下宁德时代 | 技术 + 情报 + 市场 + 持仓的综合研判 |
| 今天市场怎么样 | 指数、涨跌家数、风向、板块 |
| 半导体板块资金流 | 板块资金/行业涨跌 |
| 半导体有什么消息 | 按板块检索情报证据 |
| 今天有什么重要消息 | 24 小时高价值情报 |
| 茅台证据链 | 证据链、时间线与来源 |
| 我的持仓怎么样 | 盈亏、权重、技术评分、风险提示 |
| 我的组合风险怎么样 | 波动、回撤、相关性、行业暴露、再平衡提示 |
| 记录买入 600519 100股 1400元 | 写入交易账本 |
| 记录买入 00700 100股 380港元 | 写入港股交易账本 |
| 提醒我茅台跌破1400元 | 创建价格提醒 |
| 把宁德时代加入自选 | 加入自选并提高其情报优先级 |
| 回测 600519 | 策略回测 |
| 生成今日简报 | 生成并保存日报 |
| 刷新情报 | 立即采集一次 |

注意：自然语言记账和提醒会直接写入本地数据库；如果识别有误，可在持仓页删除交易，或在自选页删除提醒。

### 可选 LLM

在 `.env` 中配置任意 OpenAI 兼容接口：

```ini
LLM_BASE_URL=https://your-provider/v1
LLM_API_KEY=sk-...
LLM_MODEL=your-model
```

用途仅限于：把已计算好的结构化结果改写成更自然的中文解读。系统提示词要求**不得编造数字、事件或来源**，不得建议下单或修改账本。LLM 失败时自动回退到内置文本。

v0.6.0 起增加了**只读工具调用**与**事实守卫**：

- 模型可调用 `get_quote`、`get_kline`、`search_intel`、`get_evidence`、`get_market`、`get_portfolio`、`get_portfolio_risk`、`get_backtest` 八个只读工具；工具白名单硬编码，写工具永远不会暴露给 LLM。
- 模型输出先经过 `src/query/fact-guard.js`：数字必须能在结构化结果或工具返回中找到（支持亿/万/%、负号与 2% 容差）；URL 必须属于结果中的来源；`来源：X` / `据 X 报道` 的 X 必须在来源列表中；`满仓`、`建议买入`、`保证收益` 等交易指令直接拒绝。
- 守卫不通过时**丢弃模型解读**，保留规则答案，并在 API 返回 `commentaryGuard:"rejected"` 与原因；不把未校验文本展示给用户。
- `npm run eval:llm` 用 3 个离线用例验证意图一致性与守卫；未配置 key 时明确打印「跳过真实模型联调」，不声称已验证。
- 工具调用协议（OpenAI `tools/tool_choice/tool_calls`）有本地 mock 服务单测，验证只读白名单与写工具拒绝；真实模型联调需要用户提供 key。

## MCP 工具

零依赖 stdio Server，**默认只读**；写工具需要显式开启并二次确认。

```bash
npm run mcp
```

Claude Desktop / Cursor 配置示例（Windows 路径按实际修改）：

```json
{
  "mcpServers": {
    "finance-intel": {
      "command": "node",
      "args": ["D:/gupiao/finance-intel/src/mcp.js"],
      "env": { "MCP_WRITE": "0" }
    }
  }
}
```

只读工具（15 个）：

| 工具 | 用途 |
|---|---|
| `get_quote` | A 股/ETF/指数/港股/美股行情 |
| `get_kline` | 日/周/月/分钟 K 线 |
| `search_securities` | 搜索证券，返回统一 symbol |
| `search_intel` | 中文 BM25 + 混合重排情报检索 |
| `get_evidence_chain` | 标的证据链、事件图谱与引用 |
| `get_filings` | 已解析公告的财报科目/风险段落/公告分类 |
| `get_stock_brief` | 个股综合研判 |
| `get_market_overview` | 市场风向与板块 |
| `get_portfolio` | 本地持仓账本（可选 `portfolioId`） |
| `get_portfolio_risk` | 组合级风险与合成基准（可选 `portfolioId`） |
| `get_watchlist` | 自选与技术/情报摘要 |
| `get_daily_brief` | 已生成日报（只读） |
| `run_backtest` | 策略回测 |
| `get_intel_timeline` | 按日情报时间线 |
| `get_audit_log` | 写操作审计日志（只读） |

写工具（`MCP_WRITE=1` 时新增 3 个，默认不暴露）：

| 工具 | 用途 | 安全设计 |
|---|---|---|
| `record_trade` | 记录交易 | 第一次调用只返回 preview + confirmToken；带令牌再次调用才写入；参数变更/令牌重放会被拒绝 |
| `add_alert` | 新增提醒 | 同上 |
| `add_watch` | 加入自选 | 同上 |

写工具的安全约束：

- 未设置 `MCP_WRITE=1` 时，`tools/list` 不出现写工具；即使客户端硬编码调用也会返回「写工具未启用」。
- 确认令牌 5 分钟有效，只存内存；执行后立即失效；预览与确认的参数必须完全一致。
- 每次预览与执行都写入 `audit_log`（`/api/audit` 可查），记录 actor、action、target、payload、结果与成功/失败。
- 写工具只写本地 SQLite，不接券商、不下单；LLM 工具调用白名单不包含任何写工具。

工具权限（v0.7.0）：

- `MCP_TOOLS_ALLOW=get_quote,search_intel`：只暴露允许的工具；留空表示全部。
- `MCP_TOOLS_DENY=run_backtest`：显式屏蔽工具，优先级高于 allow。
- `MCP_CLIENT_PERMISSIONS={"cursor":["get_quote"],"*":["get_quote","search_intel"]}`：按 `initialize.clientInfo.name` 再取交集；未配置的客户端沿用全局结果。
- `tools/list` 与 `tools/call` 都执行同一套策略；被拒绝的调用返回明确错误。写工具仍额外受 `MCP_WRITE=1` 约束。

审计查询与导出：

- `GET /api/audit?days=30&action=<action>&actor=<name>&ok=1&limit=200`。
- `GET /api/audit/export?format=csv|json&days=30` 直接下载文件，`X-Audit-Count` 返回条数。
- `npm run audit:export -- --format=csv --days=30` 写入 `data/audit-exports/`；只有显式传 `--prune-days=180` 才会删除更早记录（先导出后清理）。

MCP Server 直接读本地 SQLite，并通过公开接口按需补行情/K 线；情报的持续采集依赖 `npm start` 的调度器。配置格式与客户端支持情况以对应客户端文档为准。

## HTTP API

所有接口返回 `{ ok: true, data }` 或 `{ ok: false, error }`。

标的统一格式：

- A 股/ETF：`600519`
- 港股：`00700` 或 `116.00700`
- 美股：`AAPL` 或 `105.AAPL`
- 指数：`1.000300`

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康状态、能力列表、采集统计、调度状态 |
| GET | `/api/market/overview` | 指数、宽度、板块、风向；`refresh=1` 强制刷新 |
| GET | `/api/quote?codes=600519,00700,105.AAPL` | 批量行情 |
| GET | `/api/kline?code=600519&period=101&limit=250&adjust=1` | K 线 |
| GET | `/api/search?q=茅台` | 本地 + 东财搜索 |
| GET | `/api/intel?days=7&kind=live&symbol=600519&q=&minImportance=0.5&limit=50` | 情报检索 |
| GET | `/api/evidence?symbol=600519&days=30&q=降息` | 证据链 / BM25 检索 |
| GET | `/api/intel/timeline?code=600519&days=30` | 按日时间线 |
| GET | `/api/filings?symbol=105.AAPL&limit=20` | 已解析公告列表与解析器健康状态 |
| GET | `/api/filing/:id` | 单条公告解析结果与原文链接 |
| POST | `/api/filings/parse` | `{ "symbol": "106.MCD", "limit": 5 }` 或 `{ "id": "sec:..." }` 按需解析 |
| GET | `/api/stock/600519` | 行情 + K 线 + 技术 + 情报 + 证据链 + 公告解析 + 研判 |
| GET/POST | `/api/watchlist` | 自选列表/新增（支持港美股） |
| DELETE | `/api/watchlist/:code` | 移除自选 |
| GET/POST | `/api/trades` | 交易列表/新增（支持港美股与 `portfolioId`） |
| DELETE | `/api/trades/:id` | 删除交易 |
| GET | `/api/portfolios` | 多组合列表 |
| POST | `/api/portfolios` | 新建组合 `{ "name": "长期组合" }` |
| DELETE | `/api/portfolios/:id` | 删除空组合（默认组合不可删） |
| GET | `/api/portfolio?portfolio=1` | 持仓、现金、多币种折算与权益 |
| GET | `/api/portfolio/risk?portfolio=1` | 组合级风险与合成基准 |
| GET | `/api/portfolio/performance?portfolio=1&days=180&benchmark=historical` | TWR/MWR/基准/现金/权益曲线；`benchmark=historical` 使用历史权重 |
| POST | `/api/portfolio/rebalance` | 目标权重/等权/风险平价/行业中性清单；支持 `maxWeightPct`、`maxIndustryWeightPct`、`fees`（不执行） |
| GET/POST | `/api/cashflows?portfolio=1` | 现金流水列表/新增（正入金、负出金） |
| DELETE | `/api/cashflows/:id` | 删除资金流水 |
| GET | `/api/fx/history?currency=USD&days=180` | USD/CNH、HKD/CNH 历史汇率 |
| GET | `/api/alerts` | 提醒列表 |
| POST | `/api/alerts` | 新增提醒 |
| DELETE | `/api/alerts/:id` | 删除提醒 |
| POST | `/api/alerts/:id/rearm` | 重新启用提醒 |
| POST | `/api/alerts/check` | 立即检查提醒 |
| GET | `/api/alerts/status` | 服务内提醒检查状态与离线 tick 最近结果 |
| GET | `/api/push/vapid` | 推送状态与公钥；未配置时显式降级 |
| POST | `/api/push/subscribe` | 保存浏览器推送订阅（需 VAPID） |
| POST | `/api/push/unsubscribe` | 删除推送订阅 |
| GET | `/api/push/subscriptions` | 订阅数量与脱敏 endpoint |
| POST | `/api/push/test` | 发送测试推送（需 VAPID） |
| GET | `/api/brief?date=YYYY-MM-DD` | 查询日报 |
| POST | `/api/brief/generate` | 生成日报 |
| GET | `/api/backtest?code=600519&days=500` | 策略回测 |
| POST | `/api/ask` | `{ "q": "今天市场怎么样" }` |
| POST | `/api/refresh` | `{ "scope": "all" \| "intel" \| "filings" \| "market" }` |
| GET | `/api/audit?limit=30&days=&action=&actor=&ok=` | MCP 写操作审计日志 |
| GET | `/api/audit/export?format=csv&days=30` | 审计导出（CSV/JSON 直接下载） |
| GET | `/api/runs` | 采集运行日志 |

## PWA、通知与离线

- `manifest.webmanifest` + Service Worker：可安装到桌面/手机。
- 静态壳（页面/样式/脚本/图标）与 `offline.html` 优先缓存；`/api/*` **不被 Service Worker 缓存**，在线时始终读网络，避免把旧价格当成实时价格。
- **离线快照**：前端对可缓存的 GET 接口（市场概览、情报前 40 条、自选、提醒、持仓、组合、日报等）在 localStorage 保存最近一次成功结果；请求失败时回退快照，并在顶部显示「快照 · MM-DD HH:mm」或「离线快照 · …」，同时提示数据可能过期。快照最多保留 24 组、每组 250KB 以内；不可缓存接口（问答、刷新、个股详情、K 线、搜索、推送、审计导出）不走快照。
- 导航网络失败时依次回退到缓存的 `/` 与 `offline.html`；恢复网络后成功请求会清除快照标识。
- 自选页「开启通知」申请浏览器通知权限；提醒触发时同时弹出站内提示和系统通知（需浏览器允许且页面在后台运行）。
- **服务关闭时的提醒**：`npm run alerts:tick` 直接读 SQLite 并拉行情检查一次提醒；可用 `npm run alerts:task -- install` 注册 Windows 计划任务（每 5 分钟、隐藏窗口、需当前用户登录），`status`/`remove` 查询或删除。安装计划任务会改动当前用户的系统计划任务，必须显式执行；本次交付**未自动安装**。`--notify` 会尝试 Windows 系统通知（本机未做弹窗验证）。
- **Web Push（可选）**：
  - 零依赖实现 VAPID ES256 JWT 与 RFC8291 `aes128gcm` 载荷加密；订阅保存在本地 `push_subscriptions`。
  - 未配置 `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` 时，`/api/push/vapid` 返回 `enabled:false` 与原因，页面显示「后台推送未配置（仅页面通知）」，不会假装已开启。
  - 配置方法：`npm run push:keys` 生成密钥（只打印，不改 `.env`），把公钥/私钥/`VAPID_SUBJECT` 写入 `.env` 后重启；在自选页点击「开启后台推送」。
  - **验证状态**：加密与 JWT 有离线单测（自生成临时密钥解密回环）；本次交付未配置 VAPID，因此**没有做真实推送服务端到端验证**，README/HANDOFF 不声称已验证。
- 移动端 390px 已实测无横向溢出，详情弹窗宽度不超过视口；移动端表格与聊天输入区有独立间距/安全区适配。

## 定时任务

| 任务 | 默认频率 | 说明 |
|---|---|---|
| 情报采集 | 15 分钟 | 新闻、快讯、公告、研报 |
| 市场快照 | 10 分钟 | 收盘后降为 30 分钟 |
| 提醒检查 | 60 秒 | 收盘后降为 5 分钟 |
| 每日简报 | 每天 08:35 后首次检查 | 生成一次并保存 |
| 公告解析 | 30 分钟 | 每次最多 3 篇；PDF OCR 每篇最多 8 页 |
| 证券主数据 | 24 小时 | 分页限速刷新 |
| 离线提醒 tick（可选） | 5 分钟 | 仅安装 Windows 计划任务后运行；服务关闭时兜底，需当前用户登录 |

## 配置

复制 `.env.example` 为 `.env`：

| 变量 | 默认 | 说明 |
|---|---|---|
| `HOST` | `127.0.0.1` | 监听地址 |
| `PORT` | `8787` | 端口 |
| `DATA_DIR` | `./data` | 数据库目录 |
| `LLM_BASE_URL` | 空 | OpenAI 兼容接口 |
| `LLM_API_KEY` | 空 | 密钥 |
| `LLM_MODEL` | 空 | 模型名 |
| `LLM_TEMPERATURE` | `0.3` | 温度 |
| `VAPID_PUBLIC_KEY` | 空 | Web Push 公钥（65 字节 base64url） |
| `VAPID_PRIVATE_KEY` | 空 | Web Push 私钥（32 字节 base64url，不写日志） |
| `VAPID_SUBJECT` | `mailto:finance-intel@localhost` | VAPID subject，建议改为自己的 mailto |
| `PUSH_TTL_SEC` | `86400` | 推送 TTL |
| `MCP_WRITE` | `0` | 设为 1 才暴露 MCP 写工具（两步确认 + 审计） |
| `MCP_TOOLS_ALLOW` | 空 | 逗号分隔的 MCP 工具允许列表；空表示全部 |
| `MCP_TOOLS_DENY` | 空 | 逗号分隔的 MCP 工具屏蔽列表 |
| `MCP_CLIENT_PERMISSIONS` | 空 | JSON：按 MCP 客户端名限制工具，如 `{"cursor":["get_quote"]}` |
| `FILING_PDF_OCR_PAGES` | `8` | 港交所 PDF OCR 最多读取页数 |
| `FILING_PDF_OCR_TIMEOUT_SEC` | `180` | 单篇 PDF OCR 超时秒数 |
| `INTEL_INTERVAL_MIN` | `15` | 情报采集间隔 |
| `MARKET_INTERVAL_MIN` | `10` | 市场快照间隔 |
| `BRIEF_TIME` | `08:35` | 日报时间（北京时间） |
| `BOOT_REFRESH` | `1` | 启动时立即采集 |

## 测试与验证

```bash
# 离线单元测试：指标、信号、回测、持仓、现金、TWR/MWR/XIRR、再平衡、风险、汇率、
# 证据链/图谱、标的、意图路由、公告解析、XBRL 兜底、Web Push 加密、LLM 工具调用
npm test

# 真实接口冒烟：行情（含港美股）、情报、财联社、SEC/港交所公告、公告全文解析、
# 证据图谱、多组合/现金/TWR/MWR/再平衡、历史汇率、MCP 审计、提醒、自选、回测、简报、PWA
npm run smoke

# MCP stdio：默认只读 15 工具；另在临时 DATA_DIR 验证 18 工具（含 3 个写工具）
npm run mcp:smoke

# 前端交互：无头 Edge + CDP，问答、情报、A股+港股持仓、TWR/MWR、再平衡、
# 风险曲线、证据链、K线、回测、Web Push 降级、390px 移动端
npm run ui:smoke

# 检索评估：真实快照 253 篇 / 14 查询，对比 BM25 与混合重排
npm run eval:retrieval

# LLM 离线评估：意图一致性 + 事实守卫；无 key 时明确跳过真实模型
npm run eval:llm

# 强制补采 SEC/港交所公告并批量解析（可加 --symbol=105.SMCI --parse=5 --force）
npm run filings:sync -- --parse=6

# 真实港交所 PDF OCR：下载/读取一份 PDF，验证 Windows OCR 与文本清洗
npm run pdf:smoke -- <本地PDF路径或HTTPS链接> 2

# 离线提醒：服务关闭时检查一次；注册/查询/删除 Windows 计划任务（install 会改系统）
npm run alerts:tick
npm run alerts:task -- status
npm run alerts:task -- install
npm run alerts:task -- remove

# 审计导出（默认只导出；--prune-days=N 才会删除旧记录）
npm run audit:export -- --format=csv --days=30
```

说明：

- `smoke` 需要服务已启动，会创建并清理临时组合、交易、现金流水、提醒、自选；失败时可能残留，需要手动清理。
- `smoke` 的财联社、SEC/港交所公告检查要求库里已有采集结果；空库首次安装时可能不足。
- `mcp:smoke` 直接 spawn `src/mcp.js`，默认进程强制 `MCP_WRITE=0`；写工具冒烟使用临时 `DATA_DIR`，不污染真实账本；权限探针用 `MCP_TOOLS_ALLOW` + `MCP_CLIENT_PERMISSIONS` 验证交集与拒绝。
- `ui:smoke` 默认 Windows Edge 路径，可用 `EDGE_PATH` 指定；全程无头，不打开可见窗口；包含风险平价/上限/费用、历史权重开关与断网快照回退。
- `pdf:smoke` 只在 Windows 运行；不写数据库，输出页数、字符数与 OCR 语言。
- `alerts:tick` 不启动 HTTP 服务、不打开窗口；`alerts:task install/remove` 会修改当前用户的 Windows 计划任务，必须显式执行。
- `eval:retrieval` 读取 `tests/fixtures/retrieval-eval.json`；`eval:fixture` 可从当前真实库重新生成。
- `entity:sync` 只生成候选清单到 `data/entity-candidates.json`，不改源码；审核后手动写入 `global-extra.js` 与 CIK 兜底表。

验收记录（2026-11-17，Node 24.16，真实数据）：

- 单元测试 **100 项通过**；
- 真实接口冒烟 **29 项通过**（含 PDF OCR 状态、历史权重、再平衡费用/上限/风险平价/行业中性、审计查询与导出、提醒状态）；
- 全球实体 **127 家**；情报 **1,805 条**，SEC **355 条**、港交所 **307 条**、财联社 **110 条**，港美股打标 **806 条**；
- 公告解析：已解析 **451 篇**（SEC 160、港交所 291；港交所 PDF OCR **281 篇**、带 MD&A **10 篇**）；显式降级 **206 篇**（其中 **190 篇 SEC 8-K/6-K 因 SEC 网络 403/超时仅保留提交元数据与原文链接**，14 篇港交所 PDF、2 篇港交所 HTML）；错误 **5 篇**（SEC 网络受限）；待解析 **0 篇**；
- PDF OCR 真实：泡泡玛特 7 页回购公告 10.1 秒、4,442 字符；MCD 10-Q MD&A 约 8.7 万字符、3 张分部表、1 张指引表；MRK/CAT 10-Q MD&A 约 9.0 万/10.4 万字符；QCOM 10-K 在 HTML 403 时由 XBRL 兜底，EPS 12.70 USD（修复了 1,073 百万股误当 EPS）；
- 检索评估：253 篇真实情报、14 个查询，Recall@10 **50.5% → 70.3%**，MRR **1.000 → 1.000**，增强 nDCG **0.983**；
- MCP：默认 **15 个只读工具**；`MCP_WRITE=1` 时 **18 个工具**，两步确认、令牌重放拒绝、参数变更拒绝、审计 9 条，临时库已验证；工具 allow/deny + 客户端权限交集与拒绝路径通过；
- 前端交互测试通过（11 项）：自然语言问答、80 张情报卡片、A股+港股持仓、TWR/MWR 面板、再平衡清单、风险平价/上限/费用展示、历史权重开关、风险曲线、证据链、K 线画布、回测面板、Web Push 降级、390px 移动端、断网快照回退与恢复；
- 审计导出：真实库 0 条时 CSV 表头与 `X-Audit-Count` 正常；写工具审计在临时库验证；
- 服务关闭时 `alerts:tick` 可独立检查并写入 `alertsTick` 元数据；本轮在 8787 关闭时真实触发 1 条临时提醒并清理。Windows 计划任务安装/删除脚本已实现但**未执行**；
- Web Push：VAPID/RFC8291 加密单测通过；**未配置真实 VAPID，未做真实推送服务端到端验证**；
- LLM：工具调用 mock 协议测试、事实守卫 3/3 离线用例通过；**未配置 LLM API key，未做真实模型联调**；
- Windows toast：代码路径已实现，**未在本机验证弹窗**。

## 已知限制与后续方向

当前限制：

- 港美股实体识别依赖静态实体表（127 家），不是全市场覆盖；新增公司需要补 `global-extra.js`/`global.js` 并提升 `TAGGER_VERSION` 后重标。短别名必须配消歧规则与反例。
- SEC/港交所公告每 6 小时检查一次，每家公司只保留最近 5 条；公告已全部处理（待解析 0），但其中 **190 篇 SEC 8-K/6-K 因 SEC 网络 403/超时只保留提交元数据**，14 篇港交所 PDF、2 篇港交所 HTML 降级，5 篇 SEC 解析失败；网络恢复后可用 `POST /api/filings/parse {id}` 或 `filings:sync --symbol=... --force` 重试。
- SEC Archives 有频率限制（本次 QCOM 10-K 再次遇到 403）；HTML 不可达时只用 XBRL 兜底财报数字，**不提供 MD&A/分部/指引段落**，且需要 accession 精确匹配；XBRL 也没有覆盖所有科目。
- 10-K/10-Q 的币种默认按 USD（`currencyAssumption` 字段标注）；20-F/40-F 按表内币种识别。极端情况下若 10-K/10-Q 以其他币种报告，需人工核对。
- **港交所 PDF OCR 仅 Windows**：依赖系统自带 OCR 语言包；结果是近似文本，默认只读前 8 页，**不抽取结构化财务数字**，金额/科目必须核对原文；非 Windows 或无语言包时显式降级。
- **MD&A/分部/指引表是启发式抽取**：HTML 压成纯文本后按标题和关键词定位，可能漏掉改写标题或把目录命中排除；分部/指引表保留原始行，可能混入邻近表格，需要人工核对。
- **EPS 宁可缺失也不乱取**：只接受 per-share 分段与 `Diluted earnings per share` 下的 Net income；非常规 EPS 排版可能不输出，而不是猜测。
- 检索评估集的期望文档由 `goldTerms` 字面命中自动标注，不是人工相关性评分；数字用于对比重排，不等于产品级检索质量。
- 组合合计口径为 CNY；持仓成本/市值按当前汇率折算，TWR/MWR 与资金流水按历史汇率折算，两者口径不同；非人民币现金也按对应币种记录。
- 合成基准默认当前权重；`benchmark=historical` 用持仓与收盘价推算历史权重，权重缺失日会回退并告警，仍不是官方指数编制口径。
- 港股/美股再平衡按 1 股估算，未接入每手股数；A 股按 100 股整数倍。交易成本只按用户输入 bps/最低费用估算，不含印花税地区差异、滑点与真实佣金；清单只做建议，不执行交易。
- 风险平价只按逆波动率分配，未考虑相关性/风险贡献；行业中性是“行业间等权”，不是相对基准行业权重中性。
- TWR/MWR 依赖完整入金/出金流水；现金为负且无流水时 TWR 仅作未注资口径参考，MWR 不可用；不是税务/券商对账单口径。
- 情绪与重要度是词典/规则口径，不是新闻语义理解；LLM 只做解读，不替代规则。
- Web Push 代码路径与加密已单测，但本次未配置 VAPID，**未做真实推送服务端到端验证**；Service Worker 需要 localhost/HTTPS。
- LLM 工具调用与事实守卫只有离线/mock 验证，**未配置真实 API key**；守卫只覆盖阿拉伯数字，中文数字（如「三家」）不在覆盖范围；守卫可能误拒正常解读，此时回退规则答案。
- MCP 写工具默认关闭；v0.7.0 增加了工具 allow/deny 与按客户端名的交集限制，但仍**不是多用户鉴权**；本服务无鉴权，不要直接暴露到公网。
- 审计只记录本地写操作；导出是明文 CSV/JSON，`--prune-days` 会实际删除旧记录，需先导出并确认。
- **无服务提醒**需手动运行 `alerts:tick` 或显式安装 Windows 计划任务；任务只在当前用户登录时运行，系统通知未在本机验证弹窗；服务与任务同时活跃时可能重复检查（提醒本身一次性触发，但仍可能出现并发窗口）。
- **离线快照**是本地缓存数据，页面会显示截止时间；断网/服务不可用时仍可能过期，不能当实时行情。
- 无交易执行、无券商对接、无现金利息；东财接口无 SLA，限流时保留缓存并标注。

后续可做：

1. 全市场港美股代码/别名同步与人工审核工作流；SEC CIK 自动维护。
2. 港交所 PDF 文本层（ToUnicode）优先、OCR 表格结构化与语言包检测；SEC MD&A/分部/指引表规范化与人工校对界面。
3. 人工标注检索评估集、可选轻量向量检索；证据图谱增加事件因果/时间链权重。
4. Web Push 真实 VAPID 端到端验证、订阅失效清理与推送频率控制；Windows toast 真机验证与提醒去重。
5. LLM 工具调用真实模型评估、中文数字/来源域名守卫、解读拒答率监控。
6. 更完整风险模型（相关性/风险贡献/风险预算）、每手股数、按市场与用户配置的税费/佣金、历史成本汇率。
7. MCP 多用户鉴权、审计归档轮转策略、按调用方配额。

## 参考项目

工作区中的以下项目用于调研产品形态与数据源，本项目未复制其代码，全部为新实现：

- [TrendRadar](https://github.com/sansan0/TrendRadar)：热点聚合、关键词筛选、AI 分析、MCP 查询的产品思路。
- [FinanceMCP](https://github.com/guangxiangdebizi/FinanceMCP) 与 [stock-sdk-mcp](https://github.com/chengzuopeng/stock-sdk-mcp)：金融数据工具目录、技术指标与数据源路由的参考。
- [quant-python-ai](https://github.com/aidatatools/quant-python-ai)：新闻研究 Agent 管道与来源引用的参考。
- [InvestorX] 每日情报工作流：每日情报简报的编排思路。
- [3.0 Financial AI Systems](https://github.com/evelyyyyynnnnn/3.0-Financial-Ai-Systems)：公告增量分析的研究视角。

数据来自东方财富、新浪财经、同花顺等公开接口，版权与使用条款归原始平台所有。请控制采集频率，仅用于个人研究。

## 隐私

- 所有持仓、交易、现金流水、自选、提醒、情报、公告解析缓存、推送订阅与审计日志都存在本地 `data/finance.db`。
- 服务默认只监听本机；MCP Server 也只通过 stdio 与本地客户端通信。
- VAPID 私钥只从 `.env` 读取，不写入数据库、不返回 API、不写日志；推送 endpoint 在 API 中脱敏展示。
- 只有启用 LLM 时，才会把问题、计算后的摘要与只读工具返回的压缩结果发送到你配置的模型服务；不会上传整库数据。LLM 输出先经过事实守卫，未通过则丢弃。
- MCP 写工具默认关闭；开启后的每次预览/执行都会在本地 `audit_log` 留下记录。
