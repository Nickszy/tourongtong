# invest-cli + 投融通业务操作 Skill

投融通（IMS）直投项目业务操作的 **CLI 工具（invest-cli）** 与配套 **Claude Skill（invest-biz-ops）**。

## 内容

- `cli/`：invest-cli —— 通过命令行查询/操作投融通直投项目（项目列表、项目详情、安全改名、表单模型、现金流、估值）。
- `.claude/skills/invest-biz-ops/`：Claude Code Skill，封装上述 CLI 的安全调用流程（写操作默认 dry-run，用户确认后才执行）。

## 使用

```bash
cd cli
npm install
export INVEST_BASE_URL='<IMS服务地址>'
export INVEST_OPERATOR_ID='<操作员ID>'
export INVEST_TOKEN='<JWT>'
npm run cli -- --help
```

认证信息也可通过 `cli/.env.local`（已 gitignore）保存；内网系统地址通过 `INVEST_BASE_URL` 配置（代码内置的默认值已脱敏为 `<IMS_BASE_URL>` 占位符，请按实际环境设置）。

> 注意：本仓库不包含任何内网地址、凭据或真实业务数据，均为占位符。
