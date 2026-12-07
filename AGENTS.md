# AGENTS.md · 任意 AI Agent 工作区入口

本文件是 `D:\gupiao\finance-intel` 的统一 Agent 入口。无论你来自 Qoder、Claude Code、Cursor、Codex 还是其他本地 Agent，先读本文件，再按需读 [HANDOFF.md](HANDOFF.md) 与 [README.md](README.md)。

## 0. 一句话

这是一个**本地运行、零第三方依赖**的 A 股 / 港股 / 美股理财情报与研究系统。用户希望你在工作区直接帮他：

1. **了解信息**：市场风向、个股行情、新闻/快讯/公告、证据链、持仓与组合风险。
2. **设置与管理提醒**：价格突破/跌破、涨幅/跌幅阈值；提醒写入本地 SQLite。
3. **解释与汇总**：用中文给出结论、依据、数据时间、降级说明；不做投资建议、不执行交易。

**当前状态：v0.7.0，服务已关闭，用户暂时不要求启动。** 不要在会话开始时自动启动服务；用户明确要求时按第 3 节执行。

---

## 1. 接手顺序

1. 读本文件（AGENTS.md）。
2. 读 `HANDOFF.md`：版本、数据状态、验证结果、历史坑。
3. 读 `README.md`：功能、API、口径、限制。
4. 检查 8787 是否有服务：`netstat -ano | grep ':8787' | grep LISTENING`。
5. 没有服务且用户没有要求启动时，**不要启动**；需要数据时先用第 4 节的 CLI/MCP 入口，或询问用户是否启动。

---

## 2. 行为准则

- 全程中文；回答简洁，先给结论，再给依据。
- 任何数字、事件、来源必须来自本地数据或公开接口；**不得编造**。
- 接口失败、缓存过期、字段缺失要明确写出来，不用“看起来正常”掩盖降级。
- 只做研究参考，不构成投资建议；不承诺收益；不执行下单、不接券商。
- 只在工作区内读写文件；不要打开用户的 IDE/浏览器等可见 GUI。
- 不要杀无关的 `node`/`msedge` 进程；只操作本项目的服务 PID。
- 需要 VAPID、LLM API key、MCP 写权限时先问用户，不要假装已验证。
- 修改代码后按阶段验证；交付包带版本号、路径、字节、MD5。

---

## 3. 启动 / 停止 / 健康检查（无可见窗口）

### 启动（用户明确要求时）

```bash
cd D:\gupiao\finance-intel
BOOT_REFRESH=0 node src/server.js > data/agent-server.log 2>&1 &
sleep 3
curl -s http://127.0.0.1:8787/api/health
```

- `BOOT_REFRESH=0` 避免启动即做长采集；需要最新数据时再调 `POST /api/refresh`。
- 服务是本地 HTTP，不打开可见窗口。
- 如果 8787 已被占用，先确认是不是本项目的服务；不要直接杀未知进程。

### 停止

```bash
netstat -ano | grep ':8787' | grep LISTENING
# 取最后一列 PID，仅杀该 PID
taskkill //F //PID <PID>
```

- 停止后询问用户是否要保留常驻；用户未要求时默认关闭。
- 不要用 `pkill node` 或杀所有 Edge/WebView 进程。

### 健康检查看什么

- `/api/health`：版本、数据量、全球实体数、公告解析状态、调度器、最近采集运行。
- `/api/config`：LLM 是否启用、采集间隔、数据目录。
- `/api/runs`：最近采集日志，失败原因在这里。

---

## 4. 不启动 HTTP 服务也能用的入口

### 4.1 CLI（直接读本地 SQLite，部分功能联网）

```bash
cd D:\gupiao\finance-intel
npm run cli -- market
npm run cli -- market --refresh
npm run cli -- quote 600519
npm run cli -- quote 00700
npm run cli -- quote 105.AAPL
npm run cli -- intel 600519
npm run cli -- intel
npm run cli -- search 半导体
npm run cli -- ask "今天市场怎么样"
npm run cli -- ask "分析一下宁德时代"
npm run cli -- ask "英伟达最近有什么消息"
npm run cli -- ask "我的持仓怎么样"
npm run cli -- ask "提醒我茅台跌破1400元"
npm run cli -- ask "把宁德时代加入自选"
npm run cli -- brief
npm run cli -- portfolio
npm run cli -- watch
npm run cli -- trades
npm run cli -- collect
npm run cli -- retag
```

- 加 `--json` 输出原始结构，适合 Agent 解析。
- `ask` 可以让 AI 用自然语言查行情/情报/持仓，也能**写入交易、提醒、自选**；写入前先向用户确认标的、方向、数量、价格/阈值。
- 提醒与服务维护（不启动 HTTP 服务）：
  - `npm run alerts:tick`：检查一次提醒（服务关闭时兜底），可加 `--notify` 尝试 Windows 通知。
  - `npm run alerts:task -- status|install|remove`：查询/安装/删除 Windows 计划任务（install/remove 会改系统，必须用户明确同意）。
  - `npm run audit:export -- --format=csv --days=30`：导出审计；只有 `--prune-days=N` 才删除旧记录。
  - `npm run pdf:smoke -- <PDF路径或URL> 2`：真实港交所 PDF OCR 验证，不写库。
- `collect` 会联网采集情报和市场快照；不需要 HTTP 服务。
- `intel`/`search`/`portfolio` 只读本地库；库为空或数据过期时先 `collect`。

### 4.2 MCP stdio（无需 HTTP 服务）

```bash
npm run mcp
```

- 默认 **15 个只读工具**：行情、K 线、检索、证据链、公告解析、研判、市场、持仓、组合风险、自选、日报、回测、时间线、审计。
- 写工具（记录交易/加提醒/加自选）默认关闭；只有 `MCP_WRITE=1` 时才暴露，且需要两步确认 + 审计。开启前必须得到用户明确同意。
- 工具权限：`MCP_TOOLS_ALLOW` / `MCP_TOOLS_DENY` / `MCP_CLIENT_PERMISSIONS`（JSON，按 `clientInfo.name` 取交集）。被拒绝的调用会返回明确错误；这不是多用户鉴权。
- MCP 客户端配置（Windows 路径按实际修改）：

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

### 4.3 直接读库（最后手段）

`data/finance.db` 是 SQLite（WAL）。优先用 CLI/MCP，不要在服务运行时直接复制 `finance.db`（需要同时处理 `-wal`/`-shm`，或先停服务）。

---

## 5. 服务启动后的入口

- Web 控制台：`http://127.0.0.1:8787`
- 常用 REST：
  - `GET /api/health`、`GET /api/config`
  - `GET /api/market/overview`
  - `GET /api/quote?codes=600519,00700,105.AAPL`
  - `GET /api/kline?code=600519&period=101&limit=250`
  - `GET /api/intel?days=7&kind=live&symbol=600519&q=&minImportance=0.5`
  - `GET /api/evidence?symbol=600519&days=30&q=`
  - `GET /api/stock/600519`
  - `GET /api/filings?symbol=105.AAPL&limit=20`
  - `GET /api/portfolio?portfolio=1`、`GET /api/portfolio/risk?portfolio=1`
  - `GET /api/portfolio/performance?portfolio=1&days=180&benchmark=historical`
  - `POST /api/portfolio/rebalance`，支持 `mode:"explicit"|"equal"|"riskParity"|"sectorNeutral"`、`maxWeightPct`、`maxIndustryWeightPct`、`fees`（只生成建议）
  - `GET/POST /api/alerts`、`POST /api/alerts/:id/rearm`、`POST /api/alerts/check`、`GET /api/alerts/status`
  - `GET /api/watchlist`、`GET /api/trades`、`GET /api/brief`
  - `POST /api/ask`，body `{ "q": "今天市场怎么样" }`
  - `POST /api/refresh`，body `{ "scope": "intel" | "market" | "filings" | "all" }`
  - `GET /api/audit?days=30&action=&actor=&ok=`、`GET /api/audit/export?format=csv|json&days=30`
- 所有接口统一返回 `{ ok: true, data }` 或 `{ ok: false, error }`（审计导出直接返回文件流）。
- API 表与字段口径见 `README.md`；不要凭印象调用未文档化的路径。

---

## 6. 标准工作流

### 6.1 帮用户了解信息

1. 先看市场：`/api/market/overview` 或 `npm run cli -- market`；说明风向、涨跌家数、板块、数据时间。
2. 看个股：`/api/quote` + `/api/stock/:code`；给价格、涨跌幅、技术评分、支撑/压力、止损参考。
3. 看消息：`/api/intel`、`/api/evidence`、`/api/filings`；**引用标题、来源、发布时间、原文链接**。
4. 港美股：统一用 `105.AAPL`、`116.00700`、`106.MCD` 等 secid；名称识别依赖 127 家静态实体表，未覆盖公司要说明。
5. 回答格式建议：
   - 结论：一句话。
   - 依据：3-5 条，带数字与来源。
   - 时间与口径：实时/缓存、当前汇率/历史汇率、是否降级。
   - 风险：数据缺失、样本不足、公告 PDF 未解析等。
6. 不把规则结果说成“预测”；不给出“满仓/梭哈/保证收益”等指令。

### 6.2 帮用户设提醒

1. 确认：标的（代码/名称）、类型（价格突破/跌破、涨幅/跌幅）、阈值、币种。
2. 写入方式（任选其一）：
   - 自然语言：`npm run cli -- ask "提醒我茅台跌破1400元"`（不需要 HTTP 服务）。
   - REST：`POST /api/alerts`，body `{"code":"600519","type":"price_below","threshold":1400}`（需要服务）。
   - MCP：`add_alert`（需要 `MCP_WRITE=1`，两步确认）。
3. 验证：启动服务后 `GET /api/alerts`；或 `POST /api/alerts/check` 看触发结果；`GET /api/alerts/status` 查看服务内最近检查与离线 tick 结果。当前没有独立的 CLI 提醒列表命令，MCP 也没有只读 `get_alerts` 工具；需要列表/检查时启动服务或直接用 HTTP API。
4. 说明触发机制：
   - 提醒是**一次性**的，触发后 `active=false`；可 `POST /api/alerts/:id/rearm` 重新启用。
   - **服务内调度器约 60 秒检查一次（收盘后 5 分钟）**。
   - **服务关闭时**：运行 `npm run alerts:tick` 检查一次；要自动检查需显式安装计划任务 `npm run alerts:task -- install`（每 5 分钟、隐藏窗口、需当前用户登录）。本次交付未自动安装；安装/删除会改动用户系统，先征得同意。
   - 页面通知需要页面在后台运行；Web Push 需要 VAPID 配置（当前未配置）；`--notify` 的 Windows toast 未在本机验证弹窗。
5. 如果用户要求“关掉服务也能提醒”，按上条给出 tick + 可选计划任务方案，不要声称已自动常驻。

### 6.3 帮用户看持仓/组合

- `GET /api/portfolio?portfolio=1`：市值、现金、浮盈亏、权重、行业集中度。
- `GET /api/portfolio/risk?portfolio=1`：波动、回撤、夏普、合成基准 Beta、相关性。
- `GET /api/portfolio/performance?portfolio=1&days=180&benchmark=historical`：TWR/MWR/基准/现金；无入金流水时 MWR 不可用，要明确说；`benchmark=historical` 为历史权重口径。
- 再平衡：`POST /api/portfolio/rebalance`，可指定 `mode:"explicit"|"equal"|"riskParity"|"sectorNeutral"`、单票/行业上限、用户输入的费率 bps；费用是估算，不执行交易，港美股按 1 股。
- 多组合：`GET /api/portfolios`，交易和查询带 `portfolioId`。
- 不把当前汇率折算的成本说成历史汇率收益；两者口径不同。

### 6.4 刷新数据

- 情报/市场：`POST /api/refresh {"scope":"all"}` 或 CLI `collect`。
- 公告补采+解析：`npm run filings:sync -- --parse=6`；也可 `--symbol=105.SMCI --force`。
- 港交所 PDF：Windows 下自动 OCR（默认前 8 页，近似文本，不抽结构化数字）；非 Windows 或 OCR 无语言包时显式降级；`npm run pdf:smoke` 可验证真实 PDF。
- SEC 公告：HTML 可抽 MD&A、分部表、指引表；XBRL 兜底只有财务数字，没有这些章节。
- 历史重标：`npm run cli -- retag`（修改实体表后必须提升 `TAGGER_VERSION`）。
- SEC Archives 403 时解析器会走 XBRL 兜底；港交所 PDF 会标 `unsupported`，不是代码失败。

### 6.5 用户可以直接这样说

- “启动服务，帮我看看今天市场怎么样”
- “英伟达最近有什么消息”
- “分析一下宁德时代 / 我的持仓怎么样”
- “提醒我茅台跌破 1400 元”
- “把宁德时代加入自选”
- “今天有什么重要消息 / 生成今日简报”
- “我的组合风险怎么样”
- “关闭服务”

Agent 把每句话映射到第 4/5/6 节的 CLI、MCP 或 HTTP 入口；涉及写入时先确认参数。

---

## 7. 当前状态快照（2026-11-18，v0.7.0）

- 服务：**关闭**，8787 无监听。
- 证券主数据 5,564；情报 1,805 条（最新 2026-11-16 18:44:28）。
- SEC 公告 355 条、港交所 307 条、财联社电报 110 条；港美股打标 806 条。
- 公告解析：已解析 451 篇（SEC 160、港交所 291；PDF OCR 281、带 MD&A 10），显式降级 206 篇（190 篇 SEC 8-K/6-K 仅提交元数据、14 篇港交所 PDF、2 篇港交所 HTML），错误 5 篇，待解析 0 篇。
- 自选 5 个示例；交易 0、提醒 0、现金流水 0、组合 1（默认组合 #1）、审计 0。
- 全球实体 127 家；tagger 0.4.0；parser 1.1.0。
- 已知未验证：Web Push（无 VAPID）、LLM 真实模型（无 API key）、Windows toast 弹窗、计划任务安装（未执行）。
- 服务关闭时的提醒：可 `alerts:tick` 手动检查，或用户同意后安装计划任务。

---

## 8. 常用验证命令

```bash
cd D:\gupiao\finance-intel
npm test                 # 100 项离线单测
npm run smoke            # 29 项真实接口，需服务已启动
npm run mcp:smoke        # 15 只读 + 18 写工具（临时库）+ 权限探针
npm run ui:smoke         # 无头 Edge：11 项，含风险平价/上限/费用、历史权重、离线快照
npm run eval:retrieval   # BM25 vs 混合重排
npm run eval:llm         # 意图/事实守卫；无 key 会跳过真实模型
npm run filings:sync -- --parse=6
npm run pdf:smoke -- <PDF路径或URL> 2   # 真实 PDF OCR，不写库
npm run alerts:tick      # 不启动服务检查一次提醒
npm run alerts:task -- status   # 查询 Windows 计划任务（install/remove 需用户同意）
npm run audit:export -- --format=csv --days=30
npm run entity:sync      # 生成实体候选，不改源码
npm run push:keys        # 只打印 VAPID 密钥，不写 .env
```

- `smoke` 会写临时组合/交易/现金/提醒/自选并清理；失败时检查残留。
- `mcp:smoke` 的写工具使用临时 `DATA_DIR`，不污染真实账本。
- `ui:smoke` 全程无头，不打开可见窗口。

---

## 9. 出问题先看

1. `/api/health` 与 `/api/runs`：哪个来源失败、是否限流。
2. `data/agent-server.log`：启动/端口/未捕获错误。
3. `HANDOFF.md` 第 6 节“重要约束与坑”。
4. 行情/情报为空：先 `npm run cli -- collect` 或启动服务刷新；不要伪造数据。
5. SEC 公告解析失败：看是否 403/超时，是否走了 XBRL；港交所 PDF 是 `unsupported` 不是错误。
6. 提醒不触发：确认服务是否常驻、`POST /api/alerts/check` 是否执行、提醒是否已 `active=false`；服务关闭时运行 `npm run alerts:tick`，或确认计划任务 `npm run alerts:task -- status` 是否已安装。
7. 港交所 PDF 未解析：确认是否 Windows、系统是否有 OCR 语言包、PDF 是否超过 25MB；非 Windows 属于显式降级，不是代码失败。
8. 离线页面显示「快照」：说明请求失败或服务不可用，数据截止时间已标出；不要把它当实时行情。

---

## 10. 给用户的标准回复

- 信息类：
  > 结论：……  
  > 依据：……（来源/时间/链接）  
  > 口径：实时/缓存；当前汇率/历史汇率；降级说明。  
  > 风险：……；仅研究参考，不构成投资建议。
- 提醒类：
  > 已设置：标的/类型/阈值/币种。  
  > 触发机制：服务内调度器每约 60 秒检查；一次性触发，可重新启用。  
  > 服务关闭时：`npm run alerts:tick` 手动检查；需要自动检查可安装 Windows 计划任务（需你确认，本次未安装）。  
  > 页面通知需要页面在后台；Web Push 未配置 VAPID。

---

## 11. 不要做的事

- 不要在用户未要求时启动服务或打开可见浏览器/IDE。
- 不要编造行情、公告数字、来源或“已验证推送/LLM”。
- 不要默认开启 `MCP_WRITE=1`，不要让 LLM 决定写操作。
- 不要为了指标好看伪造入金/现金流水。
- 不要覆盖用户数据、删除 `data/` 或杀无关进程。
- 不要把本服务暴露到公网（无鉴权）。