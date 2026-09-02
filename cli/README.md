# invest-cli

投融通（IMS）直投项目安全操作 CLI。它不是独立分发物：唯一支持的安装方式是完整克隆仓库，并让同版本的 `.claude/skills/invest-biz-ops/` 编排本目录中的执行器。

CLI 负责确定性的认证、查询、预览、正式执行与复读校验。所有写命令默认只做预览；只有针对当前预览明确确认后才使用 `--apply`。企业自动选择、估值自动勾稽和缺账户自动创建等契约未完成能力会 fail closed，不得绕过 CLI。

## 环境要求

- Node.js >= 20

## 安装

```bash
npm --prefix cli ci
npm --prefix cli run self-check
```

## 登录（手机号验证码）

登录只需要手机号——operNo/token 是登录结果，不是登录输入：

```bash
# 1. 发送短信验证码
npm --prefix cli run cli -- login send --phone <11位手机号>

# 2. 输入收到的验证码完成登录
npm --prefix cli run cli -- login verify --phone <11位手机号> --msg-code <验证码>
```

`verify` 成功后，响应 `bodyBusi` 中的 `operNo` 与 `token` 自动写入 `cli/.env.local`（权限 600，已 gitignore）。后续命令自动加载凭据，无需手工 export。

```bash
npm --prefix cli run cli -- login status   # 查看凭据来源（token 打码）
npm --prefix cli run cli -- login clear    # 清除本地 token
```

出现 401 / `token解析失败` / `用户信息失效` 时不要重试旧 token，重新 `login send → verify`。

## 备选配置（环境变量，仅手工调试用）

验证码登录后通常不需要手工配置；环境变量优先于 `cli/.env.local`：

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `INVEST_BASE_URL` | 否 | 默认 `https://ims.hzbank.com.cn:9110` |
| `INVEST_OPERATOR_ID` | 否 | 操作员 ID（登录后自动保存，手工调试时才需 export） |
| `INVEST_TOKEN` | 否 | 认证 token（登录后自动保存，手工调试时才需 export） |
| `INVEST_CORP_ID` | 否 | Cookie corpId |
| `INVEST_OPER_NO` | 否 | Cookie operNo，缺省用 operatorId |
| `INVEST_JSESSIONID` | 否 | Cookie JSESSIONID |

不要把真实 token 写进仓库。查看配置状态（token 打码）：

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
  --project-no 20260715210543629 \
  --from "杭州日报" \
  --to "杭州晚报"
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
  --counter-party-id 20260416085136683 \
  --start-date 2026-03-04 --end-date 2026-05-08 \
  --page 1 --page-size 10
```

### 估值

```bash
npm --prefix cli run cli -- valuation update \
  --project-no <项目编号> --valued-date 2025-06-01 \
  --from 25000 --to 26000 \
  --from-project-valuation 2375 --project-valuation 2470

npm --prefix cli run cli -- valuation add \
  --project-no <项目编号> --valued-date 2026-12-31 \
  --valuation-method 4 --company-valuation 999 --project-valuation 95
```

`projectValuation` 的权威计算规则尚未确认，CLI 不会从持股比例自动推导；新增和修改必须同时明确提供目标项目估值，否则失败关闭。

## 开发

```bash
npm --prefix cli run typecheck   # tsc --noEmit
npm --prefix cli test            # vitest run
npm --prefix cli run self-check  # 仓库结构、版本、帮助与登录状态自检
npm --prefix cli run cli -- --help
```

## 调试约定

- 真实响应快照放 `cli/snapshots/`（已 gitignore），不提交。
- 错误输出统一脱敏 token/JSESSIONID。
- 写操作（create/saveData/upload/估值录入）留待确认测试租户后实现，将默认 dry-run 并要求显式 `--apply`。
