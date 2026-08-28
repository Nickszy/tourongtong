# invest-cli + 投融通业务操作 Skill

投融通（IMS）直投项目业务操作的 **CLI 工具（invest-cli）** 与配套 **Claude Skill（invest-biz-ops）**。

## 内容

- `cli/`：invest-cli —— 通过命令行查询/操作投融通直投项目（项目列表、项目详情、安全改名、表单模型、现金流、估值）。
- `.claude/skills/invest-biz-ops/`：Claude Code Skill，封装上述 CLI 的安全调用流程（写操作默认 dry-run，用户确认后才执行）。

## 使用

```bash
git clone https://github.com/Nickszy/tourongtong.git
cd tourongtong
npm --prefix cli install

# 发送短信验证码
npm --prefix cli run cli -- login send \
  --phone <11位手机号> \
  --operator-id <操作员ID>

# 输入收到的验证码，完成登录
npm --prefix cli run cli -- login verify \
  --phone <11位手机号> \
  --msg-code <短信验证码> \
  --operator-id <操作员ID>
```

CLI 默认连接 `https://ims.hzbank.com.cn:9110`。验证成功后，token 自动保存在 `cli/.env.local`（已 gitignore，权限 600），后续命令无需手工配置 token。

如 `INVEST_OPERATOR_ID` 已保存在 `.env.local` 或环境变量中，可省略 `--operator-id`。查看全部命令：

```bash
npm --prefix cli run cli -- --help
```

> 注意：仓库公开提供 IMS 服务地址，但不包含任何用户凭据、token、短信验证码或真实业务数据。
