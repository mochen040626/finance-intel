# CLAUDE.md · Claude Code 入口

本工作区的统一 Agent 入口是 [AGENTS.md](AGENTS.md)。请先读 AGENTS.md，再读 [HANDOFF.md](HANDOFF.md) 与 [README.md](README.md)。

当前版本 **0.7.0**，服务默认关闭，用户暂时不要求启动。不要自动启动服务或打开可见 GUI/IDE；用户要求启动时按 AGENTS.md 第 3 节无头启动。

核心事实：

- 项目：本地零依赖 A 股/港股/美股情报与研究系统。
- 用户目标：让 AI 在工作区直接帮忙了解信息、设置/管理提醒。
- 提醒写入本地 SQLite；服务内调度器约 60 秒检查一次；**服务关闭时可运行 `npm run alerts:tick`，或显式安装 Windows 计划任务 `npm run alerts:task -- install` 兜底**（本次未自动安装）。
- 默认 MCP 只读 15 工具；写工具需 `MCP_WRITE=1` 且用户明确同意；可用 `MCP_TOOLS_ALLOW` / `MCP_TOOLS_DENY` / `MCP_CLIENT_PERMISSIONS` 限制工具。
- 港交所 PDF 在 Windows 下走系统 OCR（近似文本，不抽结构化数字）；SEC 公告可抽 MD&A/分部/指引原始行。
- 组合再平衡支持费用估算、单票/行业上限、风险平价、行业中性；收益页可切换历史权重基准。
- 离线时前端回退 localStorage 快照并显示截止时间，不是实时数据。
- Web Push 未配置 VAPID、LLM 未配置 key，不要声称已端到端验证。