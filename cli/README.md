# invest-cli

投融通项目池 CLI。位置固定在 `tourongtong/cli/`，后续调试都在这里进行。

查询命令为只读操作。项目重命名命令默认也只做 dry-run；只有显式传入 `--apply` 才会请求写入，而且在完整编辑回显和保存契约未经验证时会 fail closed、拒绝发送写请求。

## 环境要求

- Node.js >= 20

## 安装

```bash
npm --prefix cli install
```

## 登录（推荐：手机号验证码）

CLI 默认连接 `https://ims.hzbank.com.cn:9110`。首次使用先通过手机号获取短信验证码：

```bash
# 1. 发送短信验证码
npm --prefix cli run cli -- login send \
  --phone <11位手机号> \
  --operator-id <操作员ID>

# 2. 收到短信后完成登录
npm --prefix cli run cli -- login verify \
  --phone <11位手机号> \
  --msg-code <短信验证码> \
  --operator-id <操作员ID>
```

`verify` 成功后会把操作员 ID 和新 token 自动保存到 `cli/.env.local`（文件权限 600，已 gitignore）。后续命令自动加载凭据，不需要手工复制或 export token。

如果 `INVEST_OPERATOR_ID` 已写入 `.env.local` 或环境变量，上述两条命令可省略 `--operator-id`。如机构要求 `corpId`，加 `--corp-id <机构编号>`。

```bash
# 查看当前登录状态（token 仅显示是否设置，不显示原文）
npm --prefix cli run cli -- login status

# 清除本地 token
npm --prefix cli run cli -- login clear
```

出现 401、`token解析失败` 或 `用户信息失效` 时，不要反复重试旧 token，重新执行 `login send` → `login verify`。

## 备选配置（环境变量）

也可以自行提供认证信息；环境变量优先于 `cli/.env.local`：

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `INVEST_BASE_URL` | 否 | 默认 `https://ims.hzbank.com.cn:9110` |
| `INVEST_OPERATOR_ID` | 是 | 操作员 ID |
| `INVEST_TOKEN` | 是 | 认证 token（验证码登录后会自动保存，无需手填） |
| `INVEST_CORP_ID` | 否 | Cookie corpId |
| `INVEST_OPER_NO` | 否 | Cookie operNo，缺省使用 operatorId |
| `INVEST_JSESSIONID` | 否 | Cookie JSESSIONID |

不要把真实 token 写入仓库。查看配置状态（token 打码）：

```bash
npm --prefix cli run cli -- config
```

## 命令

### 项目池

```bash
npm --prefix cli run cli -- project list \
  --page 1 --page-size 10 \
  --project-name 测试 --company-name 杭州 \
  --project-flow "" --project-progress "" --project-member "" \
  --output table
```

`--output` 可选 `table | json | csv`。项目列表真实响应位于 `data.dataList`，同时保留若干旧字段名兼容。

### 安全预览项目改名

```bash
npm --prefix cli run cli -- project rename \
  --project-no TEST-PROJECT-001 \
  --from "示例项目A" \
  --to "示例项目B"
```

默认只查询并显示差异，不发送写请求。命令会调用网页端同源的 `POST /investManage/investManager/getSubProjectInfo`，按项目编号精确读取详情并校验旧名称；输出中会明确显示被投企业保持不变。

`--apply` 是写入的必要但非充分条件：当前网页端保存会提交完整 `formJson`，在尚未证明局部更新安全、或未取得可无损回传的完整编辑数据时，CLI 会拒绝执行。不要尝试绕过该保护，也不要用列表记录 ID 猜测子项目 ID。

### 表单模型

```bash
npm --prefix cli run cli -- form schema --flow-type 2
npm --prefix cli run cli -- form fields --flow-type 2 --output table
```

### 现金流

```bash
npm --prefix cli run cli -- cashflow list \
  --counter-cash-flow-type 18 \
  --counter-party-id TEST-PROJECT-002 \
  --start-date 2026-03-04 --end-date 2026-05-08 \
  --page 1 --page-size 10
```

### 估值

```bash
npm --prefix cli run cli -- valuation list --project-no TEST-PROJECT-002
```

## 开发

```bash
npm --prefix cli run typecheck   # tsc --noEmit
npm --prefix cli test            # vitest run
npm --prefix cli run cli -- --help
```

## 调试约定

- 真实响应快照放 `cli/snapshots/`（已 gitignore），不提交。
- 错误输出统一脱敏 token/JSESSIONID。
- 写操作（create/saveData/upload/估值录入）留待确认测试租户后实现，将默认 dry-run 并要求显式 `--apply`。
