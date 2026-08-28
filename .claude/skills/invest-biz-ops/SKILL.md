---
name: invest-biz-ops
version: 1.0.0
description: "适用于用户查询或操作投融通（IMS）系统直投项目数据的任何请求。触发场景：按名称、关键词或项目编号查找/查看直投项目；项目改名或修改项目简称（如“把XX改名为YY”“项目简称从A改成B”）；查询项目或被投企业的估值记录；查询项目现金流；查看直投项目储备/详情表单的字段与必填项。即使用户没有明确提到“投融通”，只要意图涉及直投项目、项目编号、项目池、被投企业估值、现金流、工作流表单字段，也应使用本 skill。通过 invest-cli 安全读写真实业务系统，写操作默认 dry-run 预览、用户确认后才执行。"
metadata:
  cliLocation: "tourongtong/cli"
  cliHelp: "npm --prefix cli run cli -- --help"
---

# 投融通业务操作

通过 `tourongtong/cli`（invest-cli）操作投融通真实业务系统（默认 `https://ims.hzbank.com.cn:9110`）。

> **使用原则**：本 Skill 只调用 invest-cli 已实现的命令。**未封装的写接口一律不得绕过 CLI 自行拼装 HTTP 请求**。真实响应快照放 `cli/snapshots/`（已 gitignore），token/JSESSIONID 绝不写入文件或输出。

## 认证（每次操作前必做）

**推荐：手机号验证码登录（只需手机号；operNo/token 是登录结果，自动保存）**

```bash
cd tourongtong/cli \
  && npm run cli -- login send --phone <11位手机号>
# 用户收到短信后：
npm run cli -- login verify --phone <手机号> --msg-code <短信验证码>
```

- `verify` 成功后响应 `bodyBusi` 里的 `operNo` 与 `token` 自动写入 `cli/.env.local`（已 gitignore，权限 600）；之后所有命令自动加载，无需再 export。
- 登录不需要也不应该要求用户提供操作员 ID——那是登录响应返回的，不是登录前提。
- 查看凭据状态：`npm run cli -- login status`；清除：`npm run cli -- login clear`。

**备选：环境变量方式（仅手工调试）**

CLI 也通过环境变量读取认证（env 优先于 .env.local）：

- `INVEST_OPERATOR_ID`：操作员 ID（登录后自动保存）
- `INVEST_TOKEN`：认证 token（登录后自动保存）

可选：`INVEST_BASE_URL`（默认 `https://ims.hzbank.com.cn:9110`）、`INVEST_CORP_ID`、`INVEST_OPER_NO`、`INVEST_JSESSIONID`。

操作前在同一命令中 export 并先跑 `config` 确认（token 会被打码）：

```bash
cd tourongtong/cli \
  && export INVEST_OPERATOR_ID='<操作员>' \
  && export INVEST_TOKEN='<token>' \
  && npm run cli -- config
```

若 `config` 显示 token 已设置即可继续；出现 401 / “token解析失败” / “用户信息失效”时，说明 token 过期或错误——优先走 `login send → verify` 重新登录，不要重试旧 token。

## 已验证安全可用的命令

### 1. 查询直投项目列表

```bash
npm run cli -- project list \
  --project-name "<项目名关键词>" --company-name "" \
  --page 1 --page-size 10 --output table
```

- 列表真实响应在 `data.dataList`；`--output` 可选 `table | json | csv`。
- 用 `--project-name` 模糊筛选。若命中多条，向用户展示编号+名称列表，要求明确唯一一条后再做写操作。

### 2. 新增直投项目（高危写操作，flowType=2）

**接口契约（2026-08-28 生产前端抓包确认）**：`POST /investManage/online/form/workflow/model/create`，body `{stepFlag:"", flowType:"2", projectNo:"", formJson, originFormJson}`。formJson 为绑定键值对（项目简称两键同值：`im_project_base_info_a1.project_name` 与 `im_sub_project_info_a1.sub_project_name`），originFormJson 为原始 vModel 值。项目编号由服务端生成（17 位时间戳编号）。

```bash
# dry-run 预览
npm run cli -- project create \
  --project-name "示例项目A" \
  --company-full-name "示例被投企业股份有限公司" \
  --company-no 20260101120000001 \
  --company-section 2 \
  --establish-date 1995-08-22 \
  --registered-capital 46491.984 \
  --place "12,1201,120104" \
  --project-charge '["用户ID","组织ID","operNo"]'
# 用户明确确认后写入
npm run cli -- project create ... --apply
```

- `--company-no` 来自系统「选择企业」步骤生成的编号（企业雷达选企后返回）。
- `--company-section` 企业板块编码（抓包样例 `"2"`=深主板）；`--place` 省/市/区三级编码逗号分隔。
- `--project-charge` 负责人三元组 JSON（用户 ID/组织 ID/operNo，与页面「项目负责人」一致）。
- 同名项目服务端拒绝（HTTP 500「项目名称已存在，不允许重复添加」）。
- 行业/来源按空数组、融资历史与附件不携带；写后 `project list` 复读确认新项目编号。
- **高危**：真实创建项目并进入储备流程，必须用户明确确认后才能 `--apply`。

### 3. 项目删除（高危，deleteProjectInfoByIds）

**接口契约（2026-08-28 生产前端抓包确认）**：`POST /investManage/project/deleteProjectInfoByIds`，普通 JSON，body `{projectNos:["<编号>"], operatorId, token}`——`projectNos` 为数组支持批量，CLI 每次只删一个以防误操作。

```bash
# 预览（确认编号存在且唯一，展示名称/企业/进度）
npm run cli -- project delete --project-no <编号>
# 用户明确确认后正式执行
npm run cli -- project delete --project-no <编号> --apply
```

- 删除不可逆；执行前必须向用户展示目标项目（编号/名称/企业/进度）并获明确确认。
- 删除后自动复读项目列表，确认该编号消失，否则报错提示人工检查。
- 删除前用 `project delete`（不带 --apply）预览确认目标；该命令已在测试项目上完整验证闭环（创建→删除→列表复核）。

### 4. 项目改名（安全写操作）

**流程（必须按序执行）：**

1. 用 `project list` 找到目标，确认 `projectNo` 唯一匹配。
2. 默认 dry-run 预览（不发写请求）：

```bash
npm run cli -- project rename \
  --project-no <编号> --from "<旧名>" --to "<新名>"
```

3. 展示预览（项目编号、名称变化、被投企业保持不变），**用户明确确认后**再加 `--apply` 写入：

```bash
npm run cli -- project rename \
  --project-no <编号> --from "<旧名>" --to "<新名>" --apply
```

**写入语义（已按生产前端契约实现，勿绕过）：**

- 内部用 `getSubProjectInfo` 校验旧名，再用 `form` 模型接口读取完整 `formJsonData`，**原样回传、仅替换项目简称两个绑定字段**（`im_project_base_info_a1.project_name` 与 `im_sub_project_info_a1.sub_project_name`），走 `/investManage/online/form/workflow/model/saveData` 保存，最后复读校验。
- 只改“项目简称”，不修改被投企业名称、成员、行业、附件等。
- `--from` 与当前名称不符、双键不一致、复读失败时均会拒绝，属于正常保护。

### 5. 查询工作流表单模型

```bash
npm run cli -- form schema --flow-type 2          # 直投项目储备（新增）表单
npm run cli -- form fields --flow-type 2 --output table
```

- 直投项目**详情/编辑**表单：`stepFlag=direct-project-detail, flowType=11`（改名内部使用）。
- 直投项目**储备/新增**表单：`flowType=2`（提交走 `model/create`，已封装见第 2 节）。

### 6. 查询现金流

```bash
# 全量（推荐默认）：省略 --counter-cash-flow-type 即查询该对手方全部类型
npm run cli -- cashflow list \
  --counter-party-id <项目编号> \
  --start-date 2026-01-01 --end-date 2026-12-31 \
  --page 1 --page-size 10

# 按类型筛选：--counter-cash-flow-type <code>
npm run cli -- cashflow list \
  --counter-cash-flow-type 18 \
  --counter-party-id <项目编号> \
  --start-date 2026-01-01 --end-date 2026-12-31 \
  --page 1 --page-size 10
```

- `--counter-party-id` 传项目编号（对直投项目查询时，即为 `project list` 得到的 `projectNo`）。
- `--counter-cash-flow-type` **可选**：省略或传空串 `""` = 查询该对手方全量现金流（实测接口接受空串并返回全部类型），推荐默认不带，避免因类型编码对不上而漏查。
- 现金流类型编码字典在生产库 `ims_cash_flow_relation`（字段 `counter_cash_flow_type_value` / `cash_flow_type_value`），仓库内无静态映射；实测直投项目常见编码如 `2`、`3-1`、`3-2`。带编码查询前如不确定取值，先不带编码拉全量核对。

### 7. 新增/修改/删除现金流

**接口契约（2026-08-28 生产前端抓包确认）**：新增/修改走 `POST /investManage/investManagerCashFlow/addInvestorCashFlow`（新增）与 `editInvestorCashFlow`（修改），`Content-Type: multipart/form-data`，两个 part：`imsCashFlowDetails`（JSON 字符串）+ `modelFlag`（直投项目为 "2"）。新增时 `id` 为空串；修改时 `id` 为数字主键（`cashflow list` 查得），且修改不传 `cashFlowType` 键（只传 `counterCashFlowType`）。**删除**走 `POST /investManage/investManagerCashFlow/deleteInvestorCashFlow`，普通 JSON（非 multipart），body 为嵌套对象 `{"imsCashFlowDetails":{"id":<数字>,"counterPartyType":"10"},"operatorId","token"}`。

```bash
# 新增（dry-run 预览 → 确认后 --apply）
npm run cli -- cashflow add \
  --counter-party-id <项目编号> \
  --counter-party-full-name "<对手方全称>" \
  --deal-date 2026-08-28 \
  --deal-amt 100 \
  --counter-cash-flow-type 18 \
  --entity-id <资金主体编号> \
  --entity-full-name "<资金主体全称>" \
  --entity-account-no "<主体账户号>" \
  --counter-party-account-no "<对手方账户号>" \
  --remark "备注"
npm run cli -- cashflow add ... --apply

# 修改金额（除金额外全字段取服务器当前值；--from 并发校验）
npm run cli -- cashflow update \
  --counter-party-id <项目编号> \
  --cash-flow-id <id> \
  --from 100 --to 300
npm run cli -- cashflow update ... --apply

# 删除（高危不可逆；--expect-date 并发保护 → 用户确认后 --apply）
npm run cli -- cashflow delete \
  --counter-party-id <项目编号> \
  --cash-flow-id <id> \
  --expect-date <该记录交易日期>
npm run cli -- cashflow delete ... --apply
```

- 必填上下文（资金主体 entityId/entityFullName/entityAccountNo、对手方账户）从既有记录或系统页面获取；缺失即拒绝写入。
- `accountType` 默认 "2"（托管户，抓包固定值）；`entityType=7`、`counterPartyType=10`、`prohibitedValue=1` 由命令按契约固定提交。
- 写后复读：新增确认同日期同金额记录出现并返回新 id；修改确认金额更新且日期未漂移；删除确认该 id 消失且项目记录总数恰好减 1。
- **删除不可逆**：执行前必须向用户展示目标记录（id/日期/金额）并获明确确认；已实测全链路（新增 id=90322 → 修改 100→300 → 删除，列表恢复原样）。

### 8. 查询估值 / 估值详情

```bash
npm run cli -- valuation list --project-no <项目编号>
npm run cli -- valuation detail --project-no <项目编号> --valuation-id <id>
```

### 9. 修改估值

**接口契约（2026-08-28 生产前端抓包 + 实机复核确认）**：估值四个交易码的真实语义：

| 交易码 | 语义 | 关键参数 |
|--------|------|---------|
| `IMPV0001` | 查询估值列表 | `projectNo` + 分页 |
| `IMPV0002` | **upsert**：**无 `id` = 新增**；**带 `id` = 按 id 更新** | 全字段回传 + `id` |
| `IMPV0003` | **按 id 查详情（只读）** | body 仅 `{transCode, id}` |
| `IMPV0004` | **按 id 删除（不可逆）** | body 仅 `{transCode, id}` |

> ⚠️ 勘误：早期把 IMPV0003 误判为删除。实测（2026-08-28）IMPV0003 返回“成功”并回显完整记录但**不删除**（典型的伪成功）；生产前端「编辑」弹窗的序列是 IMPV0003 取详情 → IMPV0002 全字段保存。真正的删除是 IMPV0004，已实测验证（自建测试记录新增→修改→删除全链路，删除后列表恢复原样）。

- 同日期同方法**新增**会被服务端拒绝（`respMsg: "该估值日期已存在该估值方法！"`，注意这是「伪成功」响应：`success:true` + `code:"000000"` 但 `respCode` 为交易码回显——CLI 的 `assertBizSuccess` 已识别并报错）。
- 更新 body 必须带全字段：`valuedDate / remark / projectNo / valuationMethod / currency / fundingRound / companyValuation / shareHoldingRatio / projectValuation / liquidityDiscount / majorShareholder / isLeadInstructor / coInvestorName / isValuationAdjustmentTriggered / preValuation / realizedProfit / netBookValue / id`。缺 `id` 会变成新增。
- **IMPV0004 删除已封装为 `valuation delete`**（高危不可逆，dry-run + `--expect-date` 并发保护 + 删除后复读确认总数恰好减 1；见第 11 节）；仅用于确认可删的记录，删除前先向用户二次确认。

**命令内置三重保护：**

1. **日期唯一命中**：目标日期在项目下必须恰好匹配 1 条记录，0 条或多条都拒绝；
2. **并发校验**：`--from` 必须与服务器当前公司估值一致，否则拒绝；
3. **写后复读**：apply 后重新拉取列表，确认目标日期仍只有 1 条且公司估值已更新。

**流程（必须按序执行）：**

1. 用 `valuation list --project-no <编号>` 找到目标记录的估值日期与当前公司估值；
2. 默认 dry-run 预览（不发写请求）：

```bash
npm run cli -- valuation update \
  --project-no <项目编号> \
  --valued-date 2025-06-01 \
  --from "25000.00" --to "26000"
```

3. 展示预览（记录 id、估值日期、公司估值变化、其余字段保持不变），**用户明确确认后**再加 `--apply` 写入：

```bash
npm run cli -- valuation update \
  --project-no <项目编号> \
  --valued-date 2025-06-01 \
  --from "25000.00" --to "26000" --apply
```

- 除公司估值外，其余字段一律取服务器当前值原样回传（含 `id`，保证走更新而非新增）。
- 写响应快照存 `cli/snapshots/IMPV0002-response-<项目编号>.json`（已 gitignore）供事后核对。
- apply 后若报「同日期记录数不为 1」，说明可能产生了重复数据，必须人工在系统页面核实处理，不要重复执行。

### 10. 新增估值

```bash
# dry-run 预览
npm run cli -- valuation add \
  --project-no <项目编号> \
  --valued-date 2026-12-31 \
  --valuation-method 4 \
  --company-valuation 999
# 确认后写入
npm run cli -- valuation add ... --apply
```

- 估值方法编码：1=可比公司法 2=上市公司 3=新一轮融资 4=自定义估值 5=现金流折现。
- 目标日期下已有任一记录时拒绝新增（提示改用 `valuation update`）。
- 除日期/方法/金额外其余字段按默认值提交；写后复读确认日期唯一、金额一致，并返回新记录 id。

### 11. 删除估值

```bash
# dry-run 预览（--expect-date 为并发保护，与该记录估值日期不符时拒绝）
npm run cli -- valuation delete \
  --project-no <项目编号> \
  --valuation-id <id> \
  --expect-date <该记录估值日期>
# 用户明确确认后执行
npm run cli -- valuation delete ... --apply
```

- 删除不可逆；删除前必须向用户展示目标记录并获明确确认。
- 删除后自动复读：确认该 id 消失且项目记录总数恰好减 1，否则报错提示人工检查。

## 已确认存在但尚未封装（不要直接调用）

以下接口在生产前端已确认存在，但 CLI 尚未做成安全命令。**不要绕过 CLI 自行请求这些写接口**；如需使用，先在 `tourongtong/cli` 按“读取完整回显 → 只改目标字段 → 保存 → 复读校验”的模式实现并补测试：

- **修改项目其他字段**：复用 `saveData` 完整回传模式可扩展，但每个字段需先确认绑定键与取值口径。
- **流程提交审批**：`nodeChange`（流程节点切换）已见抓包但未封装。
- **子基金/投资主体**的对应操作。

## 常见错误

- `401 / token解析失败 / 用户信息失效` → token 过期或错误，请用户重新提供。
- 改名报“旧名称校验失败 / 双键不一致 / 复读校验失败” → 数据已被他人改动或字段异常，终止并报告，不要强行重试。
- 查询无结果 → 换 `--output json` 看原始响应确认字段。

## 开发约定

- CLI 位置固定 `tourongtong/cli/`；`npm --prefix cli run typecheck`、`npm --prefix cli test`。
- 写操作默认 dry-run，显式 `--apply` 才写入；真实快照入 `cli/snapshots/` 不提交。
