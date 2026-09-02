---
name: invest-biz-ops
version: 0.1.0
description: "适用于用户查询或操作投融通（IMS）系统直投项目数据的任何请求。触发场景：按名称、关键词或项目编号查找/查看直投项目；项目新增、改名、补充字段或删除；查询或操作项目估值；查询或操作项目现金流；查看工作流表单字段。仅在明确涉及投融通/IMS、直投项目或相关业务对象时触发，不因泛泛提到现金流而触发。通过 invest-cli 安全读写真实业务系统；首次使用主动引导手机号验证码登录，写操作默认只预览、用户确认后才正式执行。"
metadata:
  cliLocation: "cli"
  cliHelp: "npm --prefix cli run cli -- --help"
---

# 投融通业务操作

通过仓库根目录下的 `cli/`（invest-cli）操作投融通真实业务系统（默认 `https://ims.hzbank.com.cn:9110`）。

> **使用原则**：本 Skill 只调用 invest-cli 已实现的命令。**未封装的写接口一律不得绕过 CLI 自行拼装 HTTP 请求**。真实响应快照放 `cli/snapshots/`（已 gitignore），token/JSESSIONID 绝不写入文件或输出。
>
> **安装与版本前置条件**：仅支持完整 GitHub 仓库。执行任何 IMS 请求前，先以 Skill 文件所在目录向上定位仓库根目录，确认 `metadata.cliLocation` 指向仓库相对路径 `cli`，并运行 `npm --prefix cli run self-check`。不得写入开发机绝对路径。自检发现 Skill/CLI/lockfile 版本不一致时停止，要求客户更新完整仓库；不得继续调用不匹配的执行器。

## 客户首次使用与对话编排（AI 必须主动执行）

本 Skill 从 GitHub 完整仓库安装后，客户不需要先学习 CLI 命令。AI 必须按以下状态机主动引导：

1. **每个会话的首个投融通请求先检查登录状态**：

```bash
npm --prefix cli run cli -- login status --output json
```

2. 如果 `authenticated=false`：
   - 只询问客户的 11 位手机号；不要询问操作员 ID、token 或 Cookie。
   - 客户提供手机号后执行 `login send --phone <手机号>`，再请客户输入短信验证码。
   - 收到验证码后执行 `login verify --phone <手机号> --msg-code <验证码>`，然后再次运行 `login status --output json`。
   - 未完成登录前，不执行项目、估值、现金流等业务请求。
3. 如果 `authenticated=true`：直接继续客户原始请求，不重复询问手机号。
4. 后续请求出现 401、“token解析失败”或“用户信息失效”：立即停止当前业务操作，说明登录已过期，并重新从手机号验证码登录开始；不重试旧 token。
5. 客户拒绝登录时停止，不绕过 CLI 直接请求接口。

### 登录成功后的欢迎信息

每个会话只展示一次。先调用 `project list --page 1 --page-size 1 --output json`，读取 `data.total`（项目列表行位于 `data.dataList`），然后简洁告诉客户：

- “登录成功，当前共有 N 个直投项目。”（数量查询失败时只说明暂未读取到数量，不影响登录结果。）
- 当前能力菜单：
  1. 项目：查询、查看、改名、补充已验证字段、删除；项目创建仅支持预览，企业主数据契约完成前不正式执行；
  2. 估值：查询、详情、删除；新增/修改必须同时输入公司估值和项目估值；
  3. 现金流：查询、已有账户上下文下的新增/修改/删除；缺账户时只展示待抓包联动计划；
  4. 表单：查询工作流表单结构与字段。
- 可直接使用的自然语言示例：
  - “查一下云深处项目”
  - “新增一个 XX 项目，先给我预览（企业主数据标识需已确认）”
  - “修改某日期估值（公司估值和项目估值都由权威来源给出）”
  - “记录一笔现金流；没有账户时先匹配，当前缺账户创建契约会停止并说明缺口”

**能力声明必须与 CLI 实际能力一致**：企业主数据自动选择、公司估值与项目估值自动勾稽、缺账户时自动创建账户，目前仍需补齐契约，不得向客户声称已经可用。遇到这些需求，应说明缺少哪项契约并请求对应前端抓包，而不是猜字段或公式。尤其是：

- 新增项目仅在客户已经从权威企业选择器取得并复核 `companyNo` 等字段时可预览；不能用自由文本、项目列表或模糊第一条代替企业主数据。
- `valuation update/add` 在权威计算接口或明确的 `projectValuation` 输入尚未封装前，正式写入必须失败关闭；不要宣传当前命令可安全完成公司/项目估值勾稽。
- `cashflow add` 只有调用者已从已确认来源取得两侧账户号时可用；不存在账户时不得自动创建，先请求账户接口抓包。

**确认边界**：客户最初提出“新增/修改/删除”不等于正式执行授权。AI 必须先运行不带 `--apply` 的预览，展示精确目标、字段来源和全部拟变更链路；只有客户针对该次精确预览明确确认后，才能执行带 `--apply` 的正式操作。不得把登录确认、短信验证码、最初业务请求或过去一次确认当作当前写入确认。预览内容若因并发变化而改变，必须重新展示并再次确认。

## 认证（每次操作前必做）

**推荐：手机号验证码登录（只需手机号；operNo/token 是登录结果，自动保存）**

```bash
npm --prefix cli run cli -- login send --phone <11位手机号>
# 用户收到短信后：
npm --prefix cli run cli -- login verify --phone <手机号> --msg-code <短信验证码>
```

- `verify` 成功后响应 `bodyBusi` 里的 `operNo` 与 `token` 自动写入 `cli/.env.local`（已 gitignore，权限 600）；之后所有命令自动加载，无需再 export。
- 登录不需要也不应该要求用户提供操作员 ID——那是登录响应返回的，不是登录前提。
- 查看凭据状态：`npm --prefix cli run cli -- login status`；清除：`npm --prefix cli run cli -- login clear`。

**备选：环境变量方式（仅手工调试）**

CLI 也通过环境变量读取认证（env 优先于 .env.local）：

- `INVEST_OPERATOR_ID`：操作员 ID（登录后自动保存）
- `INVEST_TOKEN`：认证 token（登录后自动保存）

可选：`INVEST_BASE_URL`（默认 `https://ims.hzbank.com.cn:9110`）、`INVEST_CORP_ID`、`INVEST_OPER_NO`、`INVEST_JSESSIONID`。

操作前在同一命令中 export 并先跑 `config` 确认（token 会被打码）：

```bash
export INVEST_OPERATOR_ID='<操作员>' \
  INVEST_TOKEN='<token>'
npm --prefix cli run cli -- config
```

若 `config` 显示 token 已设置即可继续；出现 401 / “token解析失败” / “用户信息失效”时，说明 token 过期或错误——优先走 `login send → verify` 重新登录，不要重试旧 token。

## 已验证安全可用的命令

### 1. 查询直投项目列表

```bash
npm --prefix cli run cli -- project list \
  --project-name "<项目名关键词>" --company-name "" \
  --page 1 --page-size 10 --output table
```

- 列表真实响应在 `data.dataList`；`--output` 可选 `table | json | csv`。
- 用 `--project-name` 模糊筛选。若命中多条，向用户展示编号+名称列表，要求明确唯一一条后再做写操作。

### 3. 新增直投项目（高危写操作，flowType=2）

**接口契约（2026-08-28 生产前端抓包确认）**：`POST /online/form/workflow/model/create`，body `{stepFlag:"", flowType:"2", projectNo:"", formJson, originFormJson}`。formJson 为绑定键值对（项目简称两键同值：`im_project_base_info_a1.project_name` 与 `im_sub_project_info_a1.sub_project_name`），originFormJson 为原始 vModel 值。项目编号由服务端生成（形如 `20260828140519990`）。

```bash
# 预览
npm --prefix cli run cli -- project create \
  --project-name "九安医疗" \
  --company-full-name "天津九安医疗电子股份有限公司" \
  --company-no 202608281155395574 \
  --company-section 2 \
  --establish-date 1995-08-22 \
  --registered-capital 46491.984 \
  --place "12,1201,120104" \
  --project-charge '["T200000000","T2O7384484755951329280","adminYSHJ"]'
# 用户明确确认后写入
npm --prefix cli run cli -- project create ... --apply
```

- `--company-no` 来自系统「选择企业」步骤生成的编号（企业雷达选企后返回）。
- `--company-section` 企业板块编码（抓包样例 `"2"`=深主板）；`--place` 省/市/区三级编码逗号分隔。
- `--project-charge` 负责人三元组 JSON（用户 ID/组织 ID/operNo，与页面「项目负责人」一致）。
- 同名项目服务端拒绝（HTTP 500「项目名称已存在，不允许重复添加」）。
- 行业/来源按空数组、融资历史与附件不携带；写后 `project list` 复读确认新项目编号。
- **高危**：真实创建项目并进入储备流程，必须用户明确确认后才能 `--apply`。

### 4. 项目删除（高危，deleteProjectInfoByIds）

**接口契约（2026-08-28 生产前端抓包确认）**：`POST /investManage/project/deleteProjectInfoByIds`，普通 JSON，body `{projectNos:["<编号>"], operatorId, token}`——`projectNos` 为数组支持批量，CLI 每次只删一个以防误操作。

```bash
# 预览（确认编号存在且唯一，展示名称/企业/进度）
npm --prefix cli run cli -- project delete --project-no <编号>
# 用户明确确认后正式执行
npm --prefix cli run cli -- project delete --project-no <编号> --apply
```

- 删除不可逆；执行前必须向用户展示目标项目（编号/名称/企业/进度）并获明确确认。
- 删除后自动复读项目列表，确认该编号消失，否则报错提示人工检查。
- 已实测闭环：项目 20260828115602938（九安医疗）删除成功，列表复核 0 条。

### 5. 项目改名（安全写操作）

**流程（必须按序执行）：**

1. 用 `project list` 找到目标，确认 `projectNo` 唯一匹配。
2. 默认预览（不发写请求）：

```bash
npm --prefix cli run cli -- project rename \
  --project-no <编号> --from "<旧名>" --to "<新名>"
```

3. 展示预览（项目编号、名称变化、被投企业保持不变），**用户明确确认后**再加 `--apply` 写入：

```bash
npm --prefix cli run cli -- project rename \
  --project-no <编号> --from "<旧名>" --to "<新名>" --apply
```

**写入语义（已按生产前端契约实现，勿绕过）：**

- 内部用 `getSubProjectInfo` 校验旧名，再用 `form` 模型接口读取完整 `formJsonData`，**原样回传、仅替换项目简称两个绑定字段**（`im_project_base_info_a1.project_name` 与 `im_sub_project_info_a1.sub_project_name`），走 `/online/form/workflow/model/saveData` 保存，最后复读校验。
- 只改“项目简称”，不修改被投企业名称、成员、行业、附件等。
- `--from` 与当前名称不符、双键不一致、复读失败时均会拒绝，属于正常保护。

### 6. 补齐云深处项目概况（已验证安全写操作）

该命令仅用于已确认项目简称为「云深处」的项目，并写入用户确认、公开信息和字典编码均已核实的字段。默认仅预览：

```bash
npm --prefix cli run cli -- project profile --project-no 20260824173527370
```

确认预览后执行：

```bash
npm --prefix cli run cli -- project profile --project-no 20260824173527370 --apply
```

- 更新成立时间（`2017-11-28`）、注册资本（服务端规范化为 `37800.00` 万元）、注册地与项目所在地（浙江/杭州/西湖区）、行业编码（`["16","17","05"]`）、主营业务与项目简介。
- 不写入企业阶段、专精特新、来源渠道等枚举口径未确认字段。
- 实现「仅填空」保护：任一目标键已有不同非空值即拒绝覆盖；读取完整 `formJsonData` 原样回传、只改上述键，写后复读校验。

### 7. 查询工作流表单模型

```bash
npm --prefix cli run cli -- form schema --flow-type 2          # 直投项目储备（新增）表单
npm --prefix cli run cli -- form fields --flow-type 2 --output table
```

- 直投项目**详情/编辑**表单：`stepFlag=direct-project-detail, flowType=11`（改名内部使用）。
- 直投项目**储备/新增**表单：`flowType=2`（提交走 `model/create`，已封装见第 3 节）。

### 8. 查询现金流

```bash
# 全量（推荐默认）：省略 --counter-cash-flow-type 即查询该对手方全部类型
npm --prefix cli run cli -- cashflow list \
  --counter-party-id <项目编号> \
  --start-date 2026-01-01 --end-date 2026-12-31 \
  --page 1 --page-size 10

# 按类型筛选：--counter-cash-flow-type <code>
npm --prefix cli run cli -- cashflow list \
  --counter-cash-flow-type 18 \
  --counter-party-id <项目编号> \
  --start-date 2026-01-01 --end-date 2026-12-31 \
  --page 1 --page-size 10
```

- `--counter-party-id` 传项目编号（对直投项目查询时，即为 `project list` 得到的 `projectNo`）。
- `--counter-cash-flow-type` **可选**：省略或传空串 `""` = 查询该对手方全量现金流（实测接口接受空串并返回全部类型），推荐默认不带，避免因类型编码对不上而漏查。
- 现金流类型编码字典在生产库 `ims_cash_flow_relation`（字段 `counter_cash_flow_type_value` / `cash_flow_type_value`），仓库内无静态映射；实测直投项目常见编码如 `2`、`3-1`、`3-2`。带编码查询前如不确定取值，先不带编码拉全量核对。

### 9. 新增/修改/删除现金流（安全写操作）

**接口契约（2026-08-28 生产前端抓包确认）**：新增/修改走 `POST /investManage/investManagerCashFlow/addInvestorCashFlow`（新增）与 `editInvestorCashFlow`（修改），`Content-Type: multipart/form-data`，两个 part：`imsCashFlowDetails`（JSON 字符串）+ `modelFlag`（直投项目为 "2"）。新增时 `id` 为空串；修改时 `id` 为数字主键（`cashflow list` 查得），且修改不传 `cashFlowType` 键（只传 `counterCashFlowType`）。**删除**走 `POST /investManage/investManagerCashFlow/deleteInvestorCashFlow`，普通 JSON（非 multipart），body 为嵌套对象 `{"imsCashFlowDetails":{"id":<数字>,"counterPartyType":"10"},"operatorId","token"}`。

```bash
# 新增（预览 → 确认后正式执行 --apply）
npm --prefix cli run cli -- cashflow add \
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
npm --prefix cli run cli -- cashflow add ... --apply

# 修改金额（除金额外全字段取服务器当前值；--from 并发校验）
npm --prefix cli run cli -- cashflow update \
  --counter-party-id <项目编号> \
  --cash-flow-id <id> \
  --from 100 --to 300
npm --prefix cli run cli -- cashflow update ... --apply

# 删除（高危不可逆；--expect-date 并发保护 → 用户确认后 --apply）
npm --prefix cli run cli -- cashflow delete \
  --counter-party-id <项目编号> \
  --cash-flow-id <id> \
  --expect-date <该记录交易日期>
npm --prefix cli run cli -- cashflow delete ... --apply
```

- 必填上下文（资金主体 entityId/entityFullName/entityAccountNo、对手方账户）从既有记录或系统页面获取；缺失即拒绝写入。
- `accountType` 默认 "2"（托管户，抓包固定值）；`entityType=7`、`counterPartyType=10`、`prohibitedValue=1` 由命令按契约固定提交。
- 写后复读：新增确认同日期同金额记录出现并返回新 id；修改确认金额更新且日期未漂移；删除确认该 id 消失且项目记录总数恰好减 1。
- **删除不可逆**：执行前必须向用户展示目标记录（id/日期/金额）并获明确确认；已实测全链路（新增 id=90322 → 修改 100→300 → 删除，列表恢复原样）。

### 10. 查询估值 / 估值详情

```bash
npm --prefix cli run cli -- valuation list --project-no <项目编号>
npm --prefix cli run cli -- valuation detail --project-no <项目编号> --valuation-id <id>
```

### 11. 修改估值（安全写操作）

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
- **IMPV0004 删除已封装为 `valuation delete`**（高危不可逆，预览 + `--expect-date` 并发保护 + 删除后复读确认总数恰好减 1；见第 13 节）；仅用于确认可删的记录，删除前先向用户二次确认。

**命令内置三重保护：**

1. **日期唯一命中**：目标日期在项目下必须恰好匹配 1 条记录，0 条或多条都拒绝；
2. **并发校验**：`--from` 必须与服务器当前公司估值一致，否则拒绝；
3. **写后复读**：apply 后重新拉取列表，确认目标日期仍只有 1 条且公司估值已更新。

**流程（必须按序执行）：**

1. 用 `valuation list --project-no <编号>` 找到目标记录的估值日期与当前公司估值；
2. 默认预览（不发写请求）：

```bash
npm --prefix cli run cli -- valuation update \
  --project-no <项目编号> \
  --valued-date 2025-06-01 \
  --from "25000.00" --to "26000" \
  --from-project-valuation "2375.00" --project-valuation "2470.00"
```

3. 展示预览（记录 id、估值日期、公司估值旧值→新值、项目估值旧值→新值、输入依据），**用户明确确认后**再加 `--apply` 写入：

```bash
npm --prefix cli run cli -- valuation update \
  --project-no <项目编号> \
  --valued-date 2025-06-01 \
  --from "25000.00" --to "26000" \
  --from-project-valuation "2375.00" --project-valuation "2470.00" --apply
```

- 公司估值与项目估值替换为本次获批的两个目标值；其余字段一律取服务器当前详情原样回传（含 `id`，保证走更新而非新增）。
- 写响应快照存 `cli/snapshots/IMPV0002-response-<项目编号>.json`（已 gitignore）供事后核对。
- apply 后若报「同日期记录数不为 1」，说明可能产生了重复数据，必须人工在系统页面核实处理，不要重复执行。

### 12. 新增估值（安全写操作）

```bash
# 预览
npm --prefix cli run cli -- valuation add \
  --project-no <项目编号> \
  --valued-date 2026-12-31 \
  --valuation-method 4 \
  --company-valuation 999 \
  --project-valuation 95
# 确认后写入
npm --prefix cli run cli -- valuation add ... --apply
```

- 估值方法编码：1=可比公司法 2=上市公司 3=新一轮融资 4=自定义估值 5=现金流折现。
- 目标日期下已有任一记录时拒绝新增（提示改用 `valuation update`）。
- 除日期/方法/金额外其余字段按默认值提交；写后复读确认日期唯一、金额一致，并返回新记录 id。

### 13. 删除估值（高危，IMPV0004）

```bash
# 预览（--expect-date 为并发保护，与该记录估值日期不符时拒绝）
npm --prefix cli run cli -- valuation delete \
  --project-no <项目编号> \
  --valuation-id <id> \
  --expect-date <该记录估值日期>
# 用户明确确认后执行
npm --prefix cli run cli -- valuation delete ... --apply
```

- 删除不可逆；删除前必须向用户展示目标记录并获明确确认。
- 删除后自动复读：确认该 id 消失且项目记录总数恰好减 1，否则报错提示人工检查。

## 已确认存在但尚未封装（不要直接调用）

以下接口在生产前端已确认存在，但 CLI 尚未做成安全命令。**不要绕过 CLI 自行请求这些写接口**；如需使用，先在仓库的 `cli/` 按“读取完整回显 → 只改目标字段 → 保存 → 复读校验”的模式实现并补测试：

- **修改项目其他字段**：复用 `saveData` 完整回传模式可扩展，但每个字段需先确认绑定键与取值口径。
- **流程提交审批**：`nodeChange`（流程节点切换）已见抓包但未封装。
- **子基金/投资主体**的对应操作。

## 常见错误

- `401 / token解析失败 / 用户信息失效` → token 过期或错误，请用户重新提供。
- 改名报“旧名称校验失败 / 双键不一致 / 复读校验失败” → 数据已被他人改动或字段异常，终止并报告，不要强行重试。
- 查询无结果 → 换 `--output json` 看原始响应确认字段。

## 开发约定

- CLI 位置固定为仓库根目录下的 `cli/`；`npm --prefix cli run typecheck`、`npm --prefix cli test`。
- 写操作默认只预览，显式 `--apply` 才正式执行；真实快照入 `cli/snapshots/` 不提交。
