# 交接报告 · 理财情报助手 finance-intel v0.7.0

日期：2026-11-17
项目目录：`D:\gupiao\finance-intel`
当前服务：**已停止**（最终测试后关闭，8787 无监听）
最新交付包：`D:\gupiao\finance-intel-v0.7.0.zip`
包大小：**1,180,746 字节**
包 MD5：**454a1fc5fe640d1b2ecb4403cb12c71a**（同级 `finance-intel-v0.7.0.zip.md5` 同步）

> 本报告用于新会话接手。先读 [AGENTS.md]、[README.md]，再动代码。除非用户明确要求，不要启动服务、不要打开可见浏览器窗口。
>
> zip 内 HANDOFF 为打包前版本；精确校验值以工作区 HANDOFF 末尾、同级 `.md5` 和最终消息为准。

---

## 0. 任意 AI Agent 的启动与使用

用户目标：**从任意 AI Agent 直接在工作区启动，让 AI 帮忙了解信息、设置/管理提醒**。当前用户明确要求**暂时不启动服务**。

Agent 接手时：

1. 先读 `AGENTS.md`，再读本报告和 README。
2. 检查 8787：`netstat -ano | grep ':8787' | grep LISTENING`。
3. 用户没要求启动时，不要启动；用 CLI/MCP 的本地入口回答。
4. 用户要求启动时：

```bash
cd D:\gupiao\finance-intel
BOOT_REFRESH=0 node src/server.js > data/agent-server.log 2>&1 &
sleep 3
curl -s http://127.0.0.1:8787/api/health
```

5. 停止时只杀本项目 8787 的 PID，不要杀无关 node/Edge；结束后询问是否保留常驻。
6. 回答要带来源/时间/降级；不做投资建议，不执行交易。

**提醒的关键限制**：提醒写入本地 SQLite 不需要服务；服务内调度器约 60 秒检查（收盘后 5 分钟）。**服务关闭时**：`npm run alerts:tick` 可手动检查；要自动检查需显式安装 Windows 计划任务 `npm run alerts:task -- install`（每 5 分钟、隐藏窗口、需当前用户登录）。**本次交付未安装计划任务**；安装/删除会改动用户系统，必须先征得同意。Windows toast 代码路径已实现，但**未在本机验证弹窗**。

**常用入口**：

- CLI：`npm run cli -- market` / `quote 600519` / `intel 600519` / `ask "提醒我茅台跌破1400元"` / `brief` / `portfolio` / `watch` / `collect` / `retag`；加 `--json` 便于 Agent 解析。
- MCP：`npm run mcp`；默认 15 个只读工具。写工具需 `MCP_WRITE=1` + 两步确认 + 用户同意。工具可按 `MCP_TOOLS_ALLOW` / `MCP_TOOLS_DENY` / `MCP_CLIENT_PERMISSIONS` 限制。
- 离线提醒：`npm run alerts:tick`（可加 `--notify`）；计划任务 `npm run alerts:task -- status|install|remove`。
- 审计：`npm run audit:export -- --format=csv --days=30`；HTTP `GET /api/audit/export`。
- PDF OCR：`npm run pdf:smoke -- <PDF路径或URL> 2`。
- HTTP：`/api/health`、`/api/market/overview`、`/api/quote`、`/api/intel`、`/api/evidence`、`/api/stock/:code`、`/api/portfolio`、`/api/alerts`、`/api/alerts/status`、`/api/ask`、`/api/refresh`、`/api/audit/export`。
- Web：`http://127.0.0.1:8787`（仅在服务启动后）。

---

## 1. 交接摘要

本地运行的 A 股 / 港股 / 美股理财情报与研究系统，链路：

```
自主采集信息 → 持续整理情报 → 公告全文解析（HTML/PDF OCR）→ 证据链/证据图谱
→ 行情/技术/市场分析 → 多组合账本/现金/收益/费用 → 提醒/简报/离线检查
→ 自然语言/Web/CLI/MCP 查询
```

v0.7.0 在 v0.6.1 基础上完成以下未实现/后续项：

1. **港交所 PDF 文本抽取**：新增 `src/intel/pdf-ocr.ps1` + `src/intel/pdf-ocr.js`，用 Windows 自带 `Windows.Data.Pdf` 渲染与 `Windows.Media.Ocr` 识别，零 npm 依赖。默认读取前 8 页，保存清洗文本/摘要/分类/报告期，状态 `parsed`、`source:hkex-pdf-ocr`；**不抽取结构化财务数字**，明确标注 OCR 近似。非 Windows/无语言包显式降级。
2. **SEC 更深章节**：新增 MD&A/OFR 段落、分部表、指引/展望表、分部叙述句抽取；MD&A 支持 `Item 7/2/5`、正文式 `This Management's Discussion...`、弯引号；表格保留原始行。EPS 解析收紧：支持 `Diluted earnings per share` 下的 Net income 前瞻取值，`Shares used in per share calculations` 下的 Basic/Diluted 股数不再误当 EPS；列名优先日期行（QCOM 10-K EPS 12.70，不再输出 1,073）。
3. **组合进阶**：再平衡支持 `riskParity`（逆波动率）、`sectorNeutral`（行业等权）、单票/行业权重上限、交易成本/卖出税费/最低费用估算；收益页支持 `benchmark=historical` 历史权重基准（每日持仓市值权重，缺失日回退并告警）。
4. **MCP 权限与审计**：新增 `src/mcp-policy.js`，按工具 allow/deny 与客户端名交集过滤 `tools/list`/`tools/call`；审计查询支持 `days/action/actor/ok`，新增 CSV/JSON 导出与显式 `--prune-days` 清理。
5. **无服务提醒**：新增 `scripts/alerts-tick.js`（独立读库+拉行情检查）、`src/notify/toast.*`（Windows 通知）、`scripts/alert-task.js`（计划任务 + VBS 隐藏窗口，install/remove 需显式执行）；`/api/alerts/status` 与页面显示最近离线检查。
6. **离线快照**：前端对 GET 白名单缓存 localStorage，请求失败时回退并显示「快照/离线快照 · 截止时间」，恢复实时后清除；UI 冒烟含断网验证。
7. **测试/文档**：单测 100 项、接口冒烟 29 项、MCP 15/18 工具 + 权限探针、无头 Edge 11 项；README/AGENTS/CLAUDE/.env.example 同步。

### 当前本地数据状态

| 项 | 数量 |
|---|---|
| 证券主数据 | 5,564 |
| 情报 | 1,805 条（最新 2026-11-16 18:44:28） |
| SEC EDGAR 公告 | 355 条 |
| 港交所披露易公告 | 307 条 |
| 财联社电报 | 110 条 |
| 港美股打标情报 | 806 条（含公告） |
| 已解析公告 | 451 篇（SEC 160 + 港交所 291；HTML/XBRL/PDF OCR） |
| 带 MD&A 公告 | 10 篇 |
| 港交所 PDF OCR | 281 篇 |
| 显式降级公告 | 206 篇（190 篇 SEC 8-K/6-K 仅提交元数据、14 篇港交所 PDF、2 篇港交所 HTML） |
| 解析失败 | 5 篇（3 篇 MCD 强制重解析遇 SEC 断网、2 篇 XBRL 未匹配） |
| 待解析公告 | 0 篇（已全部处理） |
| 自选 | 5 个示例自选 |
| 交易 / 提醒 / 现金流水 / 审计 | 0 / 0 / 0 / 0（真实库） |
| 组合 | 1 个默认组合（id=1） |
| 历史汇率 | 300 行（USD/CNH、HKD/CNH） |
| tagger / parser | 0.4.0 / 1.1.0 |

示例自选：`510300`、`588000`、`600519`、`300750`、`002594`。用户删除后不会自动重建。

### 最近验证结果

- 单元测试：**100 项通过**（Node 24.16）。
- 真实接口冒烟：**29 项通过**（写后清理），含 PDF OCR 状态、历史权重、费用/上限/风险平价/行业中性、审计导出、提醒状态。
- MCP stdio：默认 **15 个只读工具**；`MCP_WRITE=1` 时 **18 个工具**；写工具两步确认/令牌重放拒绝/参数变更拒绝/审计通过（临时 DATA_DIR）；权限探针用 allow + client 权限验证交集与拒绝。
- 无头 Edge 交互：**11 项通过**，含风险平价/上限/费用、历史权重开关、390px、详情弹窗、Web Push 降级、断网快照与恢复。
- 检索评估：253 篇真实情报 / 14 查询，Recall@10 **50.5% → 70.3%**，MRR **1.000 → 1.000**，增强 nDCG **0.983**。
- LLM 离线评估：3/3 通过；真实模型未联调（无 key）。
- Web Push：VAPID/RFC8291 加密单测通过；真实推送未端到端验证（无 VAPID 密钥，按用户要求不生成）。
- 公告全量处理：629 篇待解析已处理完，最终 parsed 451 / unsupported 206 / error 5 / pending 0；港交所 PDF OCR 281 篇、MD&A 10 篇。SEC 当前整站 403/超时，190 篇 8-K/6-K 仅保留提交元数据（form/items/accession/原文链接），未伪造正文；网络恢复后可重试。
- 港交所 PDF OCR 真实验证：泡泡玛特回购公告 7 页，10.1 秒，4,442 字符，分类「回购」；批量 OCR 共 281 篇（1-8 页），降级 14 篇。
- SEC 真实验证：MCD 10-Q HTML 抽取收入 7,157,000,000 USD、MD&A 87,066 字符、3 张分部表、1 张指引表；MRK 10-Q MD&A 90,144 字符；CAT 10-Q MD&A 104,297 字符；QCOM 10-K HTML 403 时 XBRL 兜底，EPS 12.70（列名 2026-09-27）；全量 SEC 财报 160 篇中 78 篇 10-Q、7 篇 10-K、1 篇 20-F；3 篇 MCD 因强制重解析遇断网、2 篇 10-Q XBRL 未匹配 accession（XOM/C）。
- 审计：真实库 0 条时 CSV 表头与 `X-Audit-Count` 正常；写工具审计在临时库 9 条。
- 无服务提醒：在服务关闭、8787 无监听时插入临时价格提醒，`npm run alerts:tick` 检查 1 条并触发（贵州茅台 1457.7），`active=0`、`triggered_at` 与 `meta.alertsTick` 正确写入；临时提醒已删除，随后空库 tick 归零。
- Windows 计划任务安装/ toast 弹窗未执行、未验证。
- 独立解压验证：见文末交付包章节（打包后补充）。

---

## 2. 技术栈与硬约束

- Node.js 24（最低 22.5），**零第三方依赖**。
- 存储：内置 `node:sqlite`，数据库 `data/finance.db`。
- 网络：Node 原生 `fetch`，不使用 axios/requests。
- 前端：原生 HTML/CSS/JS，无框架、无 CDN；`public/app.js` 是 ES module。
- 服务：标准 `node:http`，默认 `127.0.0.1:8787`，无鉴权。
- 所有持仓、交易、现金、自选、提醒、情报、公告解析、推送订阅、审计均在本地 SQLite。
- 不引入交易下单、不接券商、不承诺收益。
- 不伪造数据；接口/OCR 不可用时明确降级并在界面标注。
- 文档、界面、回答使用中文。
- 需要用户输入才能完成的功能（VAPID、LLM key、MCP 写权限、计划任务安装）不得假装已验证。

**不要随意增加 npm/pip 依赖、不要换成 React/Vue、不要引入数据库服务。**

---

## 3. 已完成能力（v0.7.0 累计）

### 公告解析

- `src/intel/filing-parse.js`：纯解析；`FILING_PARSER_VERSION=1.1.0`。
- `src/intel/pdf-ocr.js` + `pdf-ocr.ps1`：Windows PDF OCR；`pdfOcrSupported()`、25MB 上限、页数/超时配置、临时文件清理。
- `src/intel/filings-store.js`：SEC HTML→XBRL 兜底；港交所 HTML；港交所 PDF 下载→OCR；状态 `parsed/unsupported/error`；`filingHealth()` 暴露 `pdfOcr`。
- SEC：财报科目、风险段落、guidance 句子、MD&A、分部表、指引表、分部叙述、Item 条目；EPS 约束与列名优先日期。
- 港交所：HTML 科目、标题分类、报告期；PDF OCR 文本/摘要（无结构化数字）。
- 调度：每 30 分钟最多 3 篇；`POST /api/refresh {scope:'filings'}`；`POST /api/filings/parse`；`npm run filings:sync`。

### 检索、证据与图谱

- `bm25RankEnhanced`：原查询 BM25 + 0.35×同义词/板块扩展 + 时间衰减（半衰期 21 天）+ 重要度。
- `buildEvidenceGraph`：情报→标的/板块/事件，事件链。
- 评估集与 `eval:retrieval` 见 README。

### 组合与风险

- 多组合、现金流水、历史汇率、TWR、XIRR/MWR、合成基准、Beta/相关性、风险提示。
- 新：再平衡费用（buyBps/sellBps/sellTaxBps/minFeeCny）、单票/行业上限、风险平价、行业中性、历史权重基准。
- 风险平价是逆波动率，不是完整风险贡献；行业中性是行业间等权。

### 提醒与离线

- 服务内调度器约 60 秒；一次性触发；`/api/alerts/status`。
- `alerts-tick.js` 独立检查；`alert-task.js` 可注册 Windows 计划任务（未执行）；`toast.ps1` 系统通知（未验证弹窗）。
- 前端 localStorage 快照 + 截止时间标识；SW 缓存版本 `finance-intel-v0.7.0`。

### MCP、LLM、推送

- MCP 15 只读 + 3 写（默认关闭）；两步确认/审计；v0.7.0 工具/客户端权限。
- LLM 只读工具调用 + 事实守卫；无 key 回退规则答案。
- Web Push 代码路径与加密单测；无 VAPID 显式降级。

---

## 4. 关键文件地图

| 文件/目录 | 职责 |
|---|---|
| `AGENTS.md` / `CLAUDE.md` | 任意 Agent 工作区入口（本次已纳入交付包） |
| `src/server.js` | HTTP 服务、静态文件、启动/初始化、启动时重标 |
| `src/config.js` | `.env`、端口、LLM、VAPID、MCP 权限、PDF OCR 配置 |
| `src/db.js` | SQLite schema/迁移、默认组合、设置、证券主数据、自选种子 |
| `src/symbols.js` / `services.js` | 标的解析、行情/K线缓存 |
| `src/sources/*` | 东财、财联社、SEC、SEC XBRL、港交所、新浪、同花顺 |
| `src/intel/filing-parse.js` | SEC/港交所 HTML 解析、MD&A/分部/指引、EPS、PDF OCR 文本清洗 |
| `src/intel/pdf-ocr.js` / `pdf-ocr.ps1` | Windows PDF OCR 封装/脚本（ASCII-only） |
| `src/intel/filings-store.js` | 公告抓取、OCR、按需/批量解析、健康状态 |
| `src/intel/evidence.js` / `synonyms.js` | BM25/证据链/图谱/同义词 |
| `src/analysis/ledger.js` | 组合/现金/汇率/TWR/XIRR/再平衡/上限/费用/风险平价/行业中性 |
| `src/analysis/performance.js` | TWR/MWR/合成基准；历史权重选项 |
| `src/analysis/benchmark.js` | 当前/历史权重合成基准 |
| `src/analysis/alerts.js` | 提醒检查；Web Push 触发 |
| `src/analysis/audit.js` | 审计写入/查询/CSV/JSON 导出/按天清理 |
| `src/mcp.js` / `src/mcp-policy.js` | MCP 工具与权限策略 |
| `src/notify/toast.js` / `toast.ps1` | Windows toast |
| `src/api/routes.js` | REST 路由（含 alerts/status、audit/export、再平衡策略） |
| `public/app.js` | 前端逻辑；离线快照、组合策略、历史权重 |
| `public/sw.js` / `offline.html` | PWA 缓存与离线壳 |
| `scripts/alerts-tick.js` | 服务关闭时的提醒检查 |
| `scripts/alert-task.js` | Windows 计划任务 install/status/remove |
| `scripts/audit-export.js` | 审计导出/可选清理 |
| `scripts/pdf-smoke.js` | 真实 PDF OCR 冒烟（不写库） |
| `scripts/smoke.js` | 29 项真实接口冒烟 |
| `scripts/mcp-smoke.js` | MCP 只读 + 权限探针 |
| `scripts/mcp-write-smoke.js` | MCP 写工具两步确认/审计（临时库） |
| `scripts/ui-smoke.js` | 无头 Edge（含离线快照） |
| `tests/` | 100 项离线单测；fixtures 为真实快照评估集 |

数据库主要表：`intel`、`securities`、`quotes`、`klines`、`watchlist`、`trades`、`portfolios`、`cash_flows`、`alerts`、`briefs`、`filing_docs`、`fx_history`、`allocation_targets`、`push_subscriptions`、`audit_log`、`runs`、`meta`。

---

## 5. 启动、测试、验证

### 启动（用户要求时）

```bash
cd D:\gupiao\finance-intel
npm start
# http://127.0.0.1:8787
```

### 全量验证

```bash
cd D:\gupiao\finance-intel
npm test            # 100 项离线单测
npm run smoke       # 29 项真实接口，需服务已启动
npm run mcp:smoke   # 15 只读 + 18 写 + 权限探针（临时库）
npm run ui:smoke    # 11 项无头 Edge，需服务已启动
npm run eval:retrieval
npm run eval:llm
npm run pdf:smoke -- <PDF路径或HKEX链接> 2
npm run alerts:tick
npm run alerts:task -- status
npm run audit:export -- --format=csv --days=30
npm run filings:sync -- --parse=6
```

说明：

- `smoke` 会创建并删除临时组合、交易、现金流水、提醒、自选；失败时可能残留，需要手动清理。
- `smoke` 的 SEC 解析可能访问 SEC（20-60 秒）；403 时走 XBRL 兜底。
- `ui:smoke` 默认 Windows Edge 路径，可用 `EDGE_PATH` 指定；不会打开可见窗口；会临时写入 A 股+港股交易并清理。
- `alerts:task install/remove` 会修改 Windows 计划任务，必须显式执行；`status` 只查询。
- `audit:export` 默认只导出；`--prune-days=N` 才会删除旧记录。
- MCP 冒烟直接 spawn `src/mcp.js`，stdout 只能输出协议 JSON，日志走 stderr。

### 当前服务状态

最终测试后已关闭。新会话先检查：

```bash
netstat -ano | grep ':8787' | grep LISTENING
```

如无输出，说明没有服务在跑。测试需要时启动，结束后询问用户是否保留。

---

## 6. 重要约束与坑

### 网络与数据源

- 本机对 `www.sec.gov` 可能出现 403/超时；`data.sec.gov` 通常可用。SEC 原文失败时走 XBRL，不要判为代码失败；QCOM 10-K 本轮就由 XBRL 兜底。
- SEC `company_tickers_exchange.json` 经常超时；`SEC_CIK_FALLBACK` + `SEC_CIK_EXTRA` 是逐条核对过的兜底。
- 东财 `clist` 可能被限流；港美股全量列表失败时不要重试风暴。
- SEC 公告去重键必须是 `sec:<accession>`；港交所 `hkex:<NEWS_ID>`。
- SEC 原文 HTML 可能 5-10MB；解析器限制 12MB。XBRL 必须按 accession 精确匹配。

### PDF OCR

- PowerShell 5.1 按 ANSI 读取 `.ps1`；**脚本必须保持 ASCII**，中文会截断字符串导致解析失败。
- 仅 Windows；依赖系统 OCR 语言包（本机 `zh-Hans-CN`）。非 Windows/无语言包返回 `unsupported`，不是代码失败。
- OCR 文本有字符误差，**不抽结构化财务数字**；`ocr.approximate=true`，UI/HANDOFF 不得声称 OCR 数字可作财报口径。
- 默认只读前 8 页（`FILING_PDF_OCR_PAGES`），单篇超时 180 秒（`FILING_PDF_OCR_TIMEOUT_SEC`）；超过 25MB 直接降级。
- 临时文件在 `data/tmp/pdf-ocr-*`，成功后清理；失败也要清理。
- 不要为了 OCR 引入 npm/Python 依赖；如后续做文本层优先，先评估 ToUnicode 与 CID 字体。

### 公告解析

- MD&A 是启发式：标题可能被改写成正文式、弯引号、en dash；目录命中会被 stop 距离过滤。当前 MCD/MRK/CAT 通过，QCOM 因 HTML 403 只有 XBRL。
- 分部/指引表只保留原始行，可能混入邻近表格；不要把它们当已标准化财务科目。
- EPS 宁可缺失也不乱取；`Shares used in per share calculations` 已被分段排除。
- 港交所 PDF 的 `status` 是 `parsed`（OCR 文本可用）或 `unsupported`（平台/语言包/体积限制）；不要因为无 metrics 就判失败。
- `filing_docs.status`：`parsed` / `unsupported` / `error`；`error` 才会在按需解析时重试。解析器变更后必须 `--force` 重解析。
- `npm run filings:sync` 会强制采集 127 家实体，可能耗时数分钟；只想解析加 `--no-collect`。

### 组合

- `trades.portfolio_id` 对旧库自动 `ALTER TABLE`；索引必须在迁移后创建。
- 默认组合 id=1 不可删除；删除组合前必须清空交易/现金流水。
- 现金余额为负时明确告警；TWR 仅作未注资口径参考，MWR 不可用；不要为指标好看伪造入金。
- 持仓成本/市值合计按当前汇率；TWR/MWR/资金流水按历史汇率；两种口径不要混写。
- 再平衡费用是用户输入费率后的估算，不是券商/税务对账单；港美股按 1 股，未接每手股数。
- 权重上限分配不完的部分保留为现金；风险平价只按逆波动率、未含相关性；行业中性是行业间等权。
- 历史权重基准需要每日持仓与收盘价；缺失日回退当前权重并告警。
- `fx_history` 首次从东财日线拉取；失败回退当前汇率并告警。

### 提醒与计划任务

- 服务与计划任务同时活跃时，可能同时检查提醒；提醒本身一次性触发，但仍有并发窗口，不要声称绝对去重。
- 计划任务需要当前用户登录；VBS 包装用于隐藏窗口。install/remove 会改系统，必须先征得用户同意。
- `alerts:tick` 只在有触发或错误时追加 `data/alerts-tick.log`；每次运行都更新 `meta.alertsTick`。
- 系统通知（toast）未在本机验证；不要声称已弹窗成功。
- 页面通知需页面在后台；Web Push 需 VAPID。

### MCP 与审计

- 默认只读；`MCP_WRITE=1` 才暴露写工具；写工具仍需两步确认。
- 权限策略：`MCP_TOOLS_ALLOW` 为空表示全部；`MCP_TOOLS_DENY` 优先；`MCP_CLIENT_PERMISSIONS` 按客户端名取交集；未配置的客户端沿用全局。
- 这不是多用户鉴权；服务无鉴权，不要暴露公网。
- 审计导出是明文；`--prune-days` 会实际删除，先导出再确认。
- 新增工具必须同步 `TOOLS/READ_TOOLS`、`callTool`、README、两个 MCP 冒烟脚本。

### 离线快照

- `/api/*` 不被 SW 缓存；快照是前端 localStorage 的本地副本，可能过期，UI 显示截止时间。
- 快照最多 24 组、每组 250KB；个股详情/K线/搜索/问答/刷新/推送/审计导出不走快照。
- 恢复网络后成功 GET 会清除快照标识；不要在后端把快照当实时数据。

### 数据与交付

- `data/` 不入交付包；SQLite 使用 WAL，服务运行时不要只复制 `finance.db`，需同时处理 `-wal`/`-shm` 或先停服务。
- 交付包命名带版本号，给出路径/字节/MD5；打包排除 `data/`、`.env`、Edge profile、截图临时文件、审计导出、node_modules/日志。
- 修改 `public/app.js`/`styles.css`/`sw.js` 后必须提升 `public/sw.js` 的 `CACHE`（当前 `finance-intel-v0.7.0`）。

---

## 7. 未完成与建议后续

v0.7.0 已完成 README「后续可做」中的 PDF 文本抽取、SEC 更深章节、风险平价/行业中性/历史权重/交易成本、MCP 权限/审计导出、离线增强；以下仍是后续项：

1. **实体全市场覆盖**：`entity-sync.js` 候选人工审核、CIK 自动维护；静态表仍 127 家。
2. **PDF 文本层优先**：对有 ToUnicode 的 PDF 做精确文本抽取，OCR 只做兜底；OCR 表格结构化与语言包自动检测。
3. **SEC 章节规范化**：MD&A/分部/指引表的人工校对界面、口径标准化；当前只保留原文行/段落。
4. **检索人工标注**：当前 goldTerms 字面标注；可做人工相关性评分与轻量向量重排。
5. **Web Push 真实验证**：用户提供/授权生成 VAPID 后做端到端订阅与推送；Windows toast 真机验证。
6. **LLM 真实模型评估**：用户提供 key 后跑 `eval:llm` 真实分支；扩展中文数字/来源域名守卫。
7. **组合进阶**：风险贡献/风险预算、每手股数、按市场/用户配置税费与佣金、历史成本汇率、多币种现金账户增强。
8. **MCP 权限**：多用户鉴权、调用方配额、审计归档轮转策略；当前只有本地环境变量策略。
9. **提醒去重**：服务与计划任务并发检查的原子性/去重；目前依赖一次性 active 标志，仍有竞态窗口。

需要用户输入才能完成的项：Web Push 的 VAPID 密钥、LLM 的 API key、MCP 写工具的真实客户端确认流程、Windows 计划任务安装许可。没有这些时应交付可降级实现并明确标注，不能声称已端到端验证。

当前待解析为 **0**；629 篇已全部处理，其中 206 篇显式降级（190 篇 SEC 8-K/6-K 因 SEC 网络 403/超时仅保留提交元数据、14 篇港交所 PDF、2 篇港交所 HTML），2 篇 SEC 10-Q XBRL 未匹配 accession。SEC 网络恢复后可用 `POST /api/filings/parse {id,force:true}` 或 `filings:sync --symbol=... --force` 重试；港交所 PDF 在 Windows 走 OCR，非 Windows 标为 `unsupported`，不是代码失败。

---

## 8. 新会话启动提示词

把下面这段直接发给新会话：

```
继续开发 D:\gupiao\finance-intel（v0.7.0）。
先读 D:\gupiao\finance-intel\HANDOFF.md、AGENTS.md 和 README.md，不要启动服务，除非我明确要求。
当前已完成：港交所 PDF Windows OCR（近似文本、不抽数字）、SEC MD&A/分部/指引表与 EPS 修复、
再平衡费用/单票行业上限/风险平价/行业中性/历史权重基准、MCP 工具与客户端权限、审计导出、
服务关闭时的 alerts-tick 与可选 Windows 计划任务、离线快照、100 项单测/29 项接口冒烟/11 项 UI 冒烟。
约束：
- 零第三方依赖，Node 24 + node:sqlite + 原生 fetch；PowerShell 脚本保持 ASCII；
- 真实数据，不允许伪造；接口/OCR 失败要显式降级；
- 规则结果可复现，LLM 只做解读；
- 按阶段推进，每阶段先跑离线测试，阶段末再跑真实冒烟；
- 需要 VAPID / LLM API key / MCP 写权限 / 计划任务安装时先问我，不要假装已验证；
- 最终跑 npm test、npm run smoke、npm run mcp:smoke；涉及前端再跑 npm run ui:smoke；
- 不要启动可见 GUI 窗口，UI 验证用无头 Edge + CDP。
可选后续：SEC 网络恢复后重试 190 篇元数据降级与 2 篇 XBRL 未匹配公告、PDF 文本层优先、人工检索评估、真实 VAPID/LLM 联调、风险贡献与每手股数。
```

---

## 9. 交接确认清单

- [x] 项目目录存在：`D:\gupiao\finance-intel`
- [x] 任意 AI Agent 入口：`AGENTS.md` + `CLAUDE.md`（本次纳入交付包）
- [x] 版本号 0.7.0（`package.json`/`config.js`/`routes.js`/`mcp.js`/`sw.js`）
- [x] 100 项离线单测通过
- [x] 29 项真实接口冒烟通过
- [x] MCP 只读 15 工具 + 写工具 18 工具 + 权限探针通过
- [x] 11 项无头 Edge 交互通过（含风险平价/上限/费用、历史权重、390px、离线快照）
- [x] 检索评估 253 篇/14 查询，Recall@10 50.5% → 70.3%
- [x] LLM 离线评估 3/3；真实模型未配置
- [x] Web Push 加密单测通过；真实推送未配置 VAPID、未端到端验证
- [x] 公告解析 451 篇（SEC 160、港交所 291；PDF OCR 281、带 MD&A 10），显式降级 206 篇（190 篇 SEC 8-K/6-K 仅元数据、14 篇港交所 PDF、2 篇港交所 HTML），错误 5 篇，待解析 0 篇
- [x] PDF OCR 真实文件验证（泡泡玛特 7 页 10.1 秒）
- [x] 服务关闭时 `alerts:tick` 真实触发 1 条并落库；临时提醒已清理
- [x] QCOM/MRK/CAT/MCD SEC 章节与 EPS 真实验证
- [x] 交易 0、提醒 0、现金流水 0、组合 1、审计 0（真实库）
- [x] 示例自选 5 个；证券 5,564；情报 1,805；SEC 355；港交所 307；财联社 110；港美股打标 806
- [x] tagger 0.4.0 / parser 1.1.0
- [x] 服务最终关闭，8787 无监听
- [ ] Windows 计划任务安装/弹窗验证（未执行，需用户同意）
- [ ] VAPID/LLM 真实联调（需用户密钥）
- [x] 独立解压验证：v0.7.0 解压到 `_verify_v070`，`npm test` 100/100 通过；`PORT=8788 BOOT_REFRESH=0` 启动后 `/api/health` 返回 0.7.0 且含新能力；验证后关闭并清理临时目录
- [x] v0.7.0 包已生成：**1,180,746 字节**，MD5 **454a1fc5fe640d1b2ecb4403cb12c71a**；同级 `.md5` 同步

---

## 10. 交付包（v0.7.0）

- 路径：`D:\gupiao\finance-intel-v0.7.0.zip`
- 大小：**1,180,746 字节**
- MD5：**454a1fc5fe640d1b2ecb4403cb12c71a**
- 同级校验文件：`D:\gupiao\finance-intel-v0.7.0.zip.md5`
- 包含：`.env.example`、`.gitignore`、`AGENTS.md`、`CLAUDE.md`、`HANDOFF.md`、`README.md`、`package.json`、`docs/assets`、`public/`、`scripts/`、`src/`、`tests/`。
- 不包含：`data/`、`.env`、`node_modules/`、日志、Edge profile、截图临时文件、审计导出。
- 独立解压验证：`_verify_v070` 中 100/100 单测通过；8788 健康检查返回 0.7.0，含 `pdf-ocr`/`sec-sections`/`rebalance-fees`/`sector-neutral`/`risk-parity`/`mcp-policy`/`audit-export`/`offline-snapshot` 等能力；验证后已关闭并清理。
- 包内 HANDOFF 为打包前版本；精确校验值以本文件、同级 `.md5` 和最终消息为准。
- 压缩使用 PowerShell Compress-Archive，zip 条目使用反斜杠路径分隔符；Windows 资源管理器与 PowerShell `Expand-Archive` 可正常解压，Git Bash `unzip` 会提示路径分隔符警告但仍可解压。
