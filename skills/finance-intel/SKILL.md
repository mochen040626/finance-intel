---
name: finance-intel
description: >
  Operate the local finance-intel system: A-share/HK/US market overview, real-time quotes,
  K-lines, news/flash/announcement intel retrieval, evidence chains, parsed SEC/HKEX filings,
  technical scoring, multi-portfolio positions with TWR/MWR and risk, price alerts, daily
  briefings, strategy backtests, and Chinese natural-language queries. Read-only MCP tools are
  exposed automatically; write actions (record trades, add alerts, add watchlist) go through the
  CLI `ask` command. Use when the user asks about market conditions, a specific stock, their
  positions/portfolio risk, setting a price alert, or generating a briefing.
---

# finance-intel · 本地理财情报助手

一个**本地运行、零第三方依赖**的 A 股 / 港股 / 美股理财情报与研究系统。数据落在本地 SQLite（`data/finance.db`）。

**定位**：只做公开信息整理与研究辅助，**不构成投资建议，不执行任何交易下单，不接券商**。市场有风险，决策需用户自行判断。

## 何时用这个技能

- 用户问「今天市场怎么样」「XX 现在多少钱」「分析一下 XX」
- 用户问「英伟达/腾讯最近有什么消息」「XX 证据链」「半导体板块资金流」
- 用户问「我的持仓怎么样」「我的组合风险怎么样」「收益怎么样」
- 用户要「提醒我茅台跌破 1400 元」「把 XX 加入自选」「记录买入 …」
- 用户要「生成今日简报」「回测 600519」

## 两条入口

本插件通过 ZCode 暴露一个 **MCP server（默认只读）**；同一套能力也有 **CLI**（读本地库 + 部分联网），两者都不需要启动 HTTP 服务。

### 1) MCP 工具（推荐，只读，插件安装后自动可用）

15 个只读工具，直接读本地 SQLite，行情/K 线按需走公开接口补：

| 工具 | 用途 |
|---|---|
| `get_quote` | A 股/ETF/指数/港股/美股实时行情（`symbols` 支持 `600519`、`116.00700`、`105.AAPL`） |
| `get_kline` | 日/周/月/分钟 K 线（`period` 101=日 102=周 103=月） |
| `search_securities` | 按名称/代码/拼音搜证券，返回统一 symbol |
| `search_intel` | 中文 BM25 + 混合重排情报检索（新闻/快讯/公告/研报） |
| `get_evidence_chain` | 标的证据链、事件图谱、来源引用 |
| `get_filings` | 已解析公告的财报科目/风险段落/公告分类 |
| `get_stock_brief` | 个股综合研判（技术+情报+市场+持仓） |
| `get_market_overview` | 市场风向、指数、涨跌家数、板块 |
| `get_portfolio` | 本地持仓账本（可选 `portfolioId`） |
| `get_portfolio_risk` | 组合级风险与合成基准 |
| `get_watchlist` | 自选与技术/情报摘要 |
| `get_daily_brief` | 已生成日报（只读） |
| `run_backtest` | 策略回测 |
| `get_intel_timeline` | 按日情报时间线 |
| `get_audit_log` | 写操作审计日志（只读） |

> 另有 3 个写工具（`record_trade` / `add_alert` / `add_watch`）**默认不暴露**（`MCP_WRITE=0`）。要写数据请用下面的 CLI `ask`。

### 2) CLI（`node src/cli.js`，需 Node 22.5+，在插件根目录运行）

```bash
node src/cli.js market                 # 市场概览（加 --refresh 强制刷新）
node src/cli.js quote 600519           # 单标的行情（00700 港股、105.AAPL 美股）
node src/cli.js intel 600519           # 个股情报
node src/cli.js search 半导体          # 检索
node src/cli.js brief                  # 今日简报
node src/cli.js portfolio              # 持仓
node src/cli.js watch                  # 自选
node src/cli.js collect                # 联网采集情报+市场快照（不需要 HTTP 服务）
node src/cli.js ask "分析一下宁德时代" # 自然语言（可查也可写入）
```

加 `--json` 输出原始结构，便于程序解析。

## 标准工作流

### 了解信息（先市场 → 再个股 → 再消息）

1. 市场：`get_market_overview` 或 `cli market`。给风向、涨跌家数、板块、**数据时间**。
2. 个股：`get_quote` + `get_stock_brief`。给价格、涨跌幅、技术评分、支撑/压力、止损参考。
3. 消息：`search_intel` / `get_evidence_chain` / `get_filings`。**必须引用标题、来源、发布时间、原文链接**。
4. 港美股用统一 secid：`116.00700`(腾讯)、`105.AAPL`(苹果)、`105.NVDA`(英伟达)。名称识别依赖 127 家静态实体表，未覆盖的公司要明确说明。

回答格式建议：

> 结论：一句话。
> 依据：3-5 条，带数字与来源。
> 口径：实时/缓存、当前汇率/历史汇率、是否降级。
> 风险：数据缺失/样本不足/公告未解析等；仅研究参考，不构成投资建议。

### 设提醒 / 记账 / 加自选（写操作）

写操作用 CLI `ask`（不需要 HTTP 服务，`MCP_WRITE` 默认关闭）：

```bash
node src/cli.js ask "提醒我茅台跌破1400元"
node src/cli.js ask "记录买入 600519 100股 1400元"
node src/cli.js ask "把宁德时代加入自选"
```

**写入前先向用户确认标的、方向、数量、价格/阈值**；识别有误可在持仓页删交易、自选页删提醒。

提醒机制（务必向用户说明，不要夸大）：

- 提醒是**一次性**的，触发后 `active=false`，可重新启用。
- **HTTP 服务内调度器约 60 秒检查一次**（收盘后降为 5 分钟）——但这需要 `node src/server.js` 常驻。
- **服务关闭时**：`node scripts/alerts-tick.js` 手动检查一次；要自动检查需显式安装 Windows 计划任务（`node scripts/alert-task.js install`，会改用户系统，**必须用户明确同意**，本插件不自动安装）。
- 页面通知需页面后台运行；Web Push 需配置 VAPID（默认未配置）。

### 看持仓 / 组合风险 / 收益

- `get_portfolio`：市值、现金、浮盈亏、权重、行业集中度。
- `get_portfolio_risk`：波动、最大回撤、夏普、合成基准 Beta、相关性、再平衡提示。
- 口径提醒：持仓成本/市值按**当前汇率**折算，TWR/MWR 与资金流水按**历史汇率**折算，两者口径不同，不要混说。缺入金流水时 MWR 不可用，要明确讲。

### 刷新数据

- 情报/市场：`cli collect`，或启动服务后 `POST /api/refresh`。
- 公告补采+解析：`node scripts/filings-sync.js --parse=6`。
- 库为空或数据过期时先 `collect`；**不要伪造行情/公告数字/来源**。

## 硬性约束（务必遵守）

- 全程中文；先给结论，再给依据。
- 任何数字、事件、来源必须来自本地数据或公开接口，**不得编造**。
- 接口失败、缓存过期、字段缺失要**明确写出降级**，不用「看起来正常」掩盖。
- **不给出**「满仓/梭哈/保证收益/建议买入」等交易指令；不把规则结果说成预测。
- 不在用户未要求时启动常驻 HTTP 服务（`src/server.js`）或打开可见浏览器/IDE。
- 本服务无鉴权，默认只监听 `127.0.0.1`，**不要暴露到公网**。
- 需要 VAPID / LLM key / MCP 写权限 / 安装计划任务时，**先问用户**，不要假装已验证。

## 可选增强（默认未配置，未端到端验证）

- **LLM 解读**：在插件根建 `.env`，配 `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL`。仅用于把已算好的结构化结果改写成自然中文，**不得编造数字/来源**，失败自动回退内置文本。
- **Web Push**：`node scripts/vapid-keys.js` 生成密钥写入 `.env` 后重启。默认未配置，页面只显示站内通知。
- **MCP 写工具**：把插件 manifest 里 `MCP_WRITE` 改为 `1` 才暴露 `record_trade`/`add_alert`/`add_watch`（两步确认 + 审计）。默认关闭，日常用 CLI `ask` 即可。

## 深入文档

插件根目录的 `README.md`（功能/API/口径/限制）、`AGENTS.md`（Agent 工作流）、`HANDOFF.md`（版本与历史坑）有更完整说明。
