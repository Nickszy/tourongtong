# invest-cli

投融通项目池 CLI。位置固定在 `tourongtong/cli/`，后续调试都在这里进行。

查询命令为只读操作。所有写操作（项目新增/删除/改名、现金流增改删、估值增改删）默认只做 dry-run 预览；只有显式传入 `--apply` 才会写入，且都带并发校验（`--from`/`--expect-date`）和写后复读校验，任一校验失败即 fail closed、拒绝发送写请求。

## 环境要求

- Node.js >= 20

## 安装

```bash
npm --prefix cli install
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
  --project-no TEST-PROJECT-001 \
  --from "示例项目A" \
  --to "示例项目B"
```

默认只查询并显示差异，不发送写请求。命令会调用网页端同源的 `POST /investManage/investManager/getSubProjectInfo`，按项目编号精确读取详情并校验旧名称；输出中会明确显示被投企业保持不变。

`--apply` 是写入的必要但非充分条件：改名按生产前端契约实现——读取完整 `formJsonData` 原样回传、仅替换项目简称两个绑定字段，写后复读校验；校验失败会 fail closed。不要尝试绕过该保护，也不要用列表记录 ID 猜测子项目 ID。

### 新增直投项目（高危写操作）

`POST /investManage/online/form/workflow/model/create`（flowType=2），项目编号由服务端生成。默认 dry-run，用户确认后才 `--apply`：

```bash
npm --prefix cli run cli -- project create \
  --project-name "示例项目A" \
  --company-full-name "示例被投企业股份有限公司" \
  --company-no 20260101120000001 \
  --company-section 2 \
  --establish-date 1995-08-22 \
  --registered-capital 46491.984 \
  --place "12,1201,120104" \
  --project-charge '["用户ID","组织ID","operNo"]'
# 确认预览后加 --apply 写入；写后自动 project list 复读新项目编号
```

- `--company-no` 来自系统「选择企业」步骤生成的编号；`--project-charge` 是项目负责人三元组 JSON（用户 ID/组织 ID/operNo，与页面「项目负责人」一致）。
- 同名项目服务端拒绝（「项目名称已存在」）。

### 删除项目（高危不可逆）

`POST /investManage/project/deleteProjectInfoByIds`。删除前从列表确认编号存在且唯一，删除后复读确认消失：

```bash
npm --prefix cli run cli -- project delete --project-no <项目编号>          # 预览
npm --prefix cli run cli -- project delete --project-no <项目编号> --apply  # 用户明确确认后执行
```

### 表单模型

```bash
npm --prefix cli run cli -- form schema --flow-type 2
npm --prefix cli run cli -- form fields --flow-type 2 --output table
```

### 现金流

```bash
# 查询（推荐省略 --counter-cash-flow-type 查全量类型）
npm --prefix cli run cli -- cashflow list \
  --counter-party-id TEST-PROJECT-002 \
  --start-date 2026-03-04 --end-date 2026-05-08 \
  --page 1 --page-size 10

# 新增（multipart 契约；默认 dry-run，确认后 --apply；写后复读确认新记录）
npm --prefix cli run cli -- cashflow add \
  --counter-party-id <项目编号> \
  --counter-party-full-name "<对手方全称>" \
  --deal-date 2026-08-28 --deal-amt 100 \
  --counter-cash-flow-type 18 \
  --entity-id <资金主体编号> --entity-full-name "<资金主体全称>" \
  --entity-account-no "<主体账户号>" --counter-party-account-no "<对手方账户号>"

# 修改金额（除金额外全字段取服务器当前值；--from 并发校验）
npm --prefix cli run cli -- cashflow update \
  --counter-party-id <项目编号> --cash-flow-id <id> --from 100 --to 300

# 删除（高危不可逆；--expect-date 并发保护）
npm --prefix cli run cli -- cashflow delete \
  --counter-party-id <项目编号> --cash-flow-id <id> --expect-date <交易日期>
```

### 估值

```bash
npm --prefix cli run cli -- valuation list --project-no TEST-PROJECT-002
npm --prefix cli run cli -- valuation detail --project-no <项目编号> --valuation-id <id>

# 修改（按估值日期唯一命中；--from 并发校验；写后复读）
npm --prefix cli run cli -- valuation update \
  --project-no <项目编号> --valued-date 2025-06-01 --from "25000.00" --to "26000"

# 新增（估值方法：1=可比公司法 2=上市公司 3=新一轮融资 4=自定义估值 5=现金流折现）
npm --prefix cli run cli -- valuation add \
  --project-no <项目编号> --valued-date 2026-12-31 --valuation-method 4 --company-valuation 999

# 删除（高危不可逆；--expect-date 并发保护）
npm --prefix cli run cli -- valuation delete \
  --project-no <项目编号> --valuation-id <id> --expect-date <估值日期>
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
- 所有写操作默认 dry-run，显式 `--apply` 才写入；写后自动复读校验。
