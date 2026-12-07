# 贡献指南

感谢关注 finance-intel。这是一个**本地运行、零第三方依赖**的理财情报与研究系统，欢迎 issue 与 PR。

## 开发环境

- Node.js **22.5+**（推荐 24，使用内置 `node:sqlite`）
- 无需 `npm install`，没有任何第三方包

```bash
git clone https://github.com/mochen040626/finance-intel.git
cd finance-intel
npm start          # http://127.0.0.1:8787
```

## 提交前请验证

```bash
npm test                 # 100 项离线单测（无需网络）
npm run mcp:smoke        # MCP stdio 只读协议冒烟
```

- `npm test` 必须全绿；新增功能请补对应离线单测。
- 涉及真实接口的行为请说明手工验证步骤（`npm run smoke` 需服务已启动，会写临时数据）。

## 代码约定

- **零依赖**：只使用 Node.js 内置模块（`node:sqlite`、`node:crypto`、`node:http` 等），不要引入 npm 包。
- **ESM**：项目为 `"type": "module"`，使用 `import`/`export`。
- **数据可追溯**：任何展示的数字、事件、来源必须来自本地库或公开接口，**不得合成/编造**；缺数据时显式降级，不用“看起来正常”掩盖。
- **不构成投资建议**：不执行交易下单、不接券商；输出研究参考口径。
- **安全默认**：MCP 写工具默认关闭（`MCP_WRITE=0`）；服务默认只监听 `127.0.0.1`；密钥只走 `.env`，不入库、不写日志。

## 提交规范

- 一个 PR 聚焦一件事，附带说明与验证方式。
- 提交信息用简洁中文或英文，说明“改了什么、为什么”。
