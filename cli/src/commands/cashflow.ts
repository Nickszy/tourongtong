import { fetchCompletePages } from "../api/client.js";
import { addInvestorCashFlow, deleteInvestorCashFlow, editInvestorCashFlow, extractCashFlowList, pageInvestorCashFlow } from "../api/endpoints.js";
import type { CashFlowAddPlan, CashFlowDeletePlan, CashFlowDetail, CashFlowUpdatePlan } from "../api/types.js";
import type { Column, OutputFormat } from "../output.js";
import { printResult } from "../output.js";
import type { InvestConfig } from "../config.js";
import { createPendingAccountPlan } from "./account.js";
import { normalizeAmount } from "./valuation.js";

const COLUMNS: Column[] = [
  { header: "交易日期", keys: ["dealDate"] },
  { header: "方向", keys: ["cashFlowFlag"] },
  { header: "金额", keys: ["dealAmt"] },
  { header: "币种", keys: ["currency"] },
  { header: "现金流类型", keys: ["cashFlowType"] },
  { header: "交易对手", keys: ["counterPartyFullName", "counterPartyShortName", "counterPartyId"] },
  { header: "主体账户", keys: ["entityAccountDetail", "entityAccountName"] },
  { header: "备注", keys: ["remark"] },
  { header: "更新时间", keys: ["updateTime"] },
];

export async function runCashFlowList(config: InvestConfig, options: {
  counterCashFlowType: string;
  counterPartyId: string;
  startDate: string;
  endDate: string;
  page: number;
  pageSize: number;
  dealDate?: string;
  counterPartyType?: string;
  accountType?: string;
  modelFlag: string;
  output: OutputFormat;
}): Promise<void> {
  const data = await pageInvestorCashFlow(config, {
    counterCashFlowType: options.counterCashFlowType,
    counterPartyId: options.counterPartyId,
    dealStartDate: options.startDate,
    dealEndDate: options.endDate,
    pageNo: options.page,
    pageSize: options.pageSize,
    dealDate: options.dealDate,
    counterPartyType: options.counterPartyType,
    accountType: options.accountType,
    modelFlag: options.modelFlag,
  });

  const records = extractCashFlowList(data);

  printResult({
    format: options.output,
    headers: COLUMNS.map((column) => column.header),
    columns: COLUMNS,
    records: records as unknown as Record<string, unknown>[],
    total: typeof data.total === "number" ? data.total : null,
    raw: data,
  });
}

/** 从该项目现金流明细中按 id 精确定位唯一一条。 */
export function findCashFlowById(
  records: CashFlowDetail[],
  counterPartyId: string,
  id: number,
): CashFlowDetail {
  const matches = records.filter((record) => record.id === id);
  if (matches.length === 0) {
    throw new Error(`对手方 ${counterPartyId} 下没有 id=${id} 的现金流记录，拒绝继续`);
  }
  if (matches.length > 1) {
    throw new Error(`现金流 id=${id} 匹配到 ${matches.length} 条记录，数据异常，拒绝继续`);
  }
  const record = matches[0];
  if (!record) throw new Error(`对手方 ${counterPartyId} 下没有 id=${id} 的现金流记录`);
  return record;
}

// ---------- 现金流写入（addInvestorCashFlow / editInvestorCashFlow multipart 契约，2026-08-28 抓包） ----------

/** 校验 yyyy-MM-dd 日期。 */
function assertDealDate(value: string, label: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${label} 日期格式应为 yyyy-MM-dd，收到：${value}`);
  }
  return value;
}

/** 校验并归一化金额（去除千分位，必须是有限数字）。 */
function assertAmount(value: string, label: string): string {
  const raw = String(value).trim().replace(/,/g, "");
  if (!raw || !Number.isFinite(Number(raw))) {
    throw new Error(`${label} 不是有效金额：${value}`);
  }
  return normalizeAmount(raw);
}

/** 从记录中读取实体（资金主体）侧信息；缺失即拒绝——这些字段抓包显示必传。 */
function requireEntityFields(record: CashFlowDetail): {
  entityId: string;
  entityFullName: string;
  entityAccountNo: string;
} {
  const entityId = record.entityId === null || record.entityId === undefined ? "" : String(record.entityId).trim();
  const entityFullName = String(record.entityFullName ?? "").trim();
  const entityAccountNo = String(record.entityAccountNo ?? "").trim();
  const missing: string[] = [];
  if (!entityId) missing.push("entityId");
  if (!entityFullName) missing.push("entityFullName");
  if (!entityAccountNo) missing.push("entityAccountNo");
  if (missing.length > 0) {
    throw new Error(`现金流记录缺少资金主体字段（${missing.join("、")}），无法构造全字段请求，拒绝写入`);
  }
  return { entityId, entityFullName, entityAccountNo };
}

/** 组装 multipart 写请求体（新增 id=""；修改 id=数字 且按抓包契约去掉 cashFlowType 键）。 */
export function buildCashFlowWriteBody(
  record: CashFlowDetail | null,
  fields: {
    counterPartyId: string;
    counterPartyFullName: string;
    dealDate: string;
    dealAmt: string;
    counterCashFlowType: string;
    entityId: string;
    entityFullName: string;
    entityAccountNo: string;
    counterPartyAccountNo: string;
    accountType: string;
    remark: string;
  },
  id: number | "",
): Parameters<typeof addInvestorCashFlow>[1] {
  const base: Parameters<typeof addInvestorCashFlow>[1] = {
    id,
    counterPartyType: "10",
    dealDate: fields.dealDate,
    dealAmt: fields.dealAmt,
    entityId: fields.entityId,
    counterCashFlowType: fields.counterCashFlowType,
    entityAccountNo: fields.entityAccountNo,
    counterPartyAccountNo: fields.counterPartyAccountNo,
    remark: fields.remark,
    entityFullName: fields.entityFullName,
    counterPartyId: fields.counterPartyId,
    entityType: "7",
    fileList: [],
    prohibitedValue: 1,
    accountType: fields.accountType,
    transactionAmount: fields.dealAmt,
  };
  if (record) {
    // 修改：保留抓包中随记录回传的辅助展示字段，剔除服务端生成的只读字段。
    const { cashFlowType: _cashFlowType, currency: _currency, ...writable } = record as Record<string, unknown>;
    return {
      ...(writable as unknown as Parameters<typeof addInvestorCashFlow>[1]),
      ...base,
      cashFlowType: undefined,
    } as Parameters<typeof addInvestorCashFlow>[1];
  }
  // 新增：cashFlowType 与 counterCashFlowType 同值（抓包契约）。
  base.cashFlowType = fields.counterCashFlowType;
  return base;
}

export function createCashFlowAddPlan(options: {
  counterPartyId: string;
  counterPartyFullName: string;
  dealDate: string;
  dealAmt: string;
  counterCashFlowType: string;
  entityId: string;
  entityFullName: string;
  entityAccountNo: string;
  counterPartyAccountNo: string;
  counterPartyAccountName?: string;
  accountType: string;
  remark: string;
  apply: boolean;
}): CashFlowAddPlan {
  assertDealDate(options.dealDate, "--deal-date");
  const dealAmt = assertAmount(options.dealAmt, "--deal-amt");
  const counterPartyId = options.counterPartyId.trim();
  if (!counterPartyId) throw new Error("--counter-party-id 不能为空");
  const entityId = options.entityId.trim();
  if (!entityId) throw new Error("--entity-id 不能为空（资金主体编号）");
  if (!options.entityFullName.trim()) throw new Error("--entity-full-name 不能为空（资金主体全称）");
  if (!options.entityAccountNo.trim()) throw new Error("--entity-account-no 不能为空（资金主体账户）");
  if (!options.counterPartyAccountNo.trim()) throw new Error("--counter-party-account-no 不能为空（对手方账户）");
  if (!options.counterCashFlowType.trim()) throw new Error("--counter-cash-flow-type 不能为空（现金流类型编码）");
  return {
    mode: options.apply ? "apply" : "dry-run",
    counterPartyId,
    dealDate: options.dealDate,
    dealAmt,
    counterCashFlowType: options.counterCashFlowType.trim(),
    entityId,
    entityFullName: options.entityFullName.trim(),
    entityAccountNo: options.entityAccountNo.trim(),
    counterPartyAccountNo: options.counterPartyAccountNo.trim(),
    counterPartyAccountName: options.counterPartyAccountName?.trim() || undefined,
    remark: options.remark ?? "",
  };
}

function printCashFlowAddPlan(plan: CashFlowAddPlan): void {
  const lines = [
    `模式：${plan.mode}`,
    `对手方项目：${plan.counterPartyId}`,
    `新增现金流：交易日期=${plan.dealDate}，金额=${plan.dealAmt}，类型编码=${plan.counterCashFlowType}`,
    `资金主体：${plan.entityFullName}（${plan.entityId}），主体账户=${plan.entityAccountNo}，对手方账户=${plan.counterPartyAccountNo}`,
    `备注：${plan.remark || "（空）"}`,
  ];
  if (plan.mode === "dry-run") {
    lines.push("结果：仅预览，未发送写请求。确认无误后加 --apply 执行写入。");
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

export function createCashFlowUpdatePlan(
  record: CashFlowDetail,
  counterPartyId: string,
  from: string,
  to: string,
  apply: boolean,
): CashFlowUpdatePlan {
  if (record.id === null || record.id === undefined) {
    throw new Error("目标现金流记录缺少 id，无法按主键修改，拒绝写入");
  }
  const expected = normalizeAmount(from);
  const current = normalizeAmount(record.dealAmt);
  if (!expected || expected !== current) {
    throw new Error(`金额并发校验失败：id=${record.id} 当前金额为“${record.dealAmt ?? "（空）"}”，不是“${from}”`);
  }
  const replacement = assertAmount(to, "--to");
  if (replacement === current) {
    throw new Error("--from 与 --to 数值相同，无需修改");
  }
  const dealDate = assertDealDate(String(record.dealDate ?? ""), "记录交易日期");
  return {
    mode: apply ? "apply" : "dry-run",
    counterPartyId,
    cashFlowId: record.id,
    dealDate,
    from: expected,
    to: replacement,
    counterCashFlowType: String(record.counterCashFlowType ?? record.cashFlowType ?? ""),
  };
}

function printCashFlowUpdatePlan(plan: CashFlowUpdatePlan): void {
  const lines = [
    `模式：${plan.mode}`,
    `对手方项目：${plan.counterPartyId}`,
    `修改现金流：id=${plan.cashFlowId}，交易日期=${plan.dealDate}`,
    `金额：${plan.from} → ${plan.to}`,
    `其余字段：保持服务器当前值不变（类型/账户/备注/资金主体等）`,
  ];
  if (plan.mode === "dry-run") {
    lines.push("结果：仅预览，未发送写请求。确认无误后加 --apply 执行写入。");
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

/** 拉取该项目全量现金流；触发防御上限或分页漂移时抛错，绝不静默截断。 */
export async function fetchAllCashFlow(config: InvestConfig, counterPartyId: string): Promise<CashFlowDetail[]> {
  return fetchCompletePages({
    pageSize: 100,
    fetchPage: async (pageNo, pageSize) => {
      const data = await pageInvestorCashFlow(config, {
        counterCashFlowType: "",
        counterPartyId,
        dealStartDate: "2000-01-01",
        dealEndDate: "2099-12-31",
        pageNo,
        pageSize,
        modelFlag: "2",
      });
      return {
        records: extractCashFlowList(data),
        total: typeof data.total === "number" ? data.total : null,
      };
    },
  });
}

async function verifyCashFlowUpdate(
  config: InvestConfig,
  counterPartyId: string,
  cashFlowId: number,
  to: string,
  dealDate: string,
): Promise<void> {
  const records = await fetchAllCashFlow(config, counterPartyId);
  const target = records.find((record) => record.id === cashFlowId);
  if (!target) {
    throw new Error(`复读校验失败：id=${cashFlowId} 不在项目现金流列表中，请人工检查`);
  }
  if (normalizeAmount(target.dealAmt) !== normalizeAmount(to)) {
    throw new Error(`写入响应成功但复读校验失败：金额仍为“${target.dealAmt ?? "（空）"}”`);
  }
  if (String(target.dealDate ?? "") !== dealDate) {
    throw new Error(`复读校验失败：交易日期变为“${target.dealDate ?? "（空）"}”（预期 ${dealDate}）`);
  }
}

/** 新增现金流（默认 dry-run，--apply 写入；写后复读确认金额/日期落库）。 */
export async function runCashFlowAdd(config: InvestConfig, options: {
  counterPartyId: string;
  counterPartyFullName: string;
  dealDate: string;
  dealAmt: string;
  counterCashFlowType: string;
  entityId: string;
  entityFullName: string;
  entityAccountNo?: string;
  counterPartyAccountNo?: string;
  counterPartyAccountName?: string;
  accountType: string;
  remark: string;
  apply?: boolean;
}): Promise<void> {
  if (!options.entityAccountNo?.trim() || !options.counterPartyAccountNo?.trim()) {
    const plan = createPendingAccountPlan({
      ownerId: options.entityId,
      ownerType: "7",
      accountType: options.accountType,
      accountNo: options.entityAccountNo,
      includeCashFlowStep: true,
    });
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    if (options.apply) {
      throw new Error("现金流正式执行已失败关闭：缺少账户时需要 listAccountInfo/getAccountListByType/addAccountByType 的完整契约；当前不会猜账号、创建账户或盲目重试");
    }
    process.stdout.write("结果：仅预览，未写入。步骤 1 的账户契约待抓包，因此步骤 2 现金流被阻断。\n");
    return;
  }
  const plan = createCashFlowAddPlan({
    ...options,
    entityAccountNo: options.entityAccountNo,
    counterPartyAccountNo: options.counterPartyAccountNo,
    apply: options.apply === true,
  });
  printCashFlowAddPlan(plan);
  if (!options.apply) return;

  const beforeRecords = await fetchAllCashFlow(config, plan.counterPartyId);
  const beforeIds = new Set(beforeRecords.map((record) => record.id).filter((id): id is number => typeof id === "number"));
  await addInvestorCashFlow(config, buildCashFlowWriteBody(null, {
    counterPartyId: plan.counterPartyId,
    counterPartyFullName: options.counterPartyFullName,
    dealDate: plan.dealDate,
    dealAmt: plan.dealAmt,
    counterCashFlowType: plan.counterCashFlowType,
    entityId: plan.entityId,
    entityFullName: plan.entityFullName,
    entityAccountNo: plan.entityAccountNo,
    counterPartyAccountNo: plan.counterPartyAccountNo,
    accountType: options.accountType,
    remark: plan.remark,
  }, ""), "2");

  // 写后复读：必须由写前/写后 id 差集唯一证明新记录，旧的同日期同金额记录不能冒充成功。
  const records = await fetchAllCashFlow(config, plan.counterPartyId);
  const created = records.filter((record) =>
    typeof record.id === "number"
    && !beforeIds.has(record.id)
    && record.dealDate === plan.dealDate
    && normalizeAmount(record.dealAmt) === normalizeAmount(plan.dealAmt)
    && String(record.counterCashFlowType ?? "") === plan.counterCashFlowType);
  if (created.length !== 1) {
    throw new Error(`复读校验失败：写前/写后 id 差集中匹配到 ${created.length} 条新现金流（预期 1 条），结果不确定，请人工检查且不要盲目重试`);
  }
  const createdRecord = created[0];
  process.stdout.write(`结果：现金流新增成功，已用 id 差集复读确认（新记录 id=${createdRecord?.id ?? "?"}）。\n`);
}

/** 修改现金流金额（默认 dry-run，--apply 写入；除金额外全字段取服务器当前值原样回传）。 */
export async function runCashFlowUpdate(config: InvestConfig, options: {
  counterPartyId: string;
  cashFlowId: number;
  from: string;
  to: string;
  apply?: boolean;
}): Promise<void> {
  const counterPartyId = options.counterPartyId.trim();
  if (!counterPartyId) throw new Error("--counter-party-id 不能为空");

  // 1) 读取当前记录并按 id 精确定位。
  const records = await fetchAllCashFlow(config, counterPartyId);
  const record = findCashFlowById(records, counterPartyId, options.cashFlowId);

  // 2) 并发校验 + 组装计划。
  const plan = createCashFlowUpdatePlan(record, counterPartyId, options.from, options.to, options.apply === true);
  printCashFlowUpdatePlan(plan);
  if (!options.apply) return;

  // 3) 修改：除金额外全字段取服务器当前值（含 id 保证走更新），按抓包契约剔除 cashFlowType 键。
  const entity = requireEntityFields(record);
  const body = buildCashFlowWriteBody(record, {
    counterPartyId,
    counterPartyFullName: String(record.counterPartyFullName ?? ""),
    dealDate: plan.dealDate,
    dealAmt: plan.to,
    counterCashFlowType: plan.counterCashFlowType,
    entityId: entity.entityId,
    entityFullName: entity.entityFullName,
    entityAccountNo: entity.entityAccountNo,
    counterPartyAccountNo: String(record.counterPartyAccountNo ?? "").trim(),
    accountType: String(record.entityAccountType ?? "2"),
    remark: String(record.remark ?? ""),
  }, plan.cashFlowId);
  await editInvestorCashFlow(config, body, "2");

  // 4) 写后复读：金额已更新、日期未漂移。
  await verifyCashFlowUpdate(config, counterPartyId, plan.cashFlowId, plan.to, plan.dealDate);
  process.stdout.write(`结果：现金流修改成功，已复读确认 id=${plan.cashFlowId} 金额为“${plan.to}”。\n`);
}

// ---------- 现金流删除（deleteInvestorCashFlow，高危不可逆） ----------

export function createCashFlowDeletePlan(
  record: CashFlowDetail,
  counterPartyId: string,
  apply: boolean,
): CashFlowDeletePlan {
  if (record.id === null || record.id === undefined) {
    throw new Error("目标现金流记录缺少 id，拒绝删除");
  }
  return {
    mode: apply ? "apply" : "dry-run",
    counterPartyId,
    cashFlowId: record.id,
    dealDate: String(record.dealDate ?? ""),
    dealAmt: record.dealAmt === null || record.dealAmt === undefined ? "" : String(record.dealAmt),
  };
}

function printCashFlowDeletePlan(plan: CashFlowDeletePlan): void {
  const lines = [
    `模式：${plan.mode}`,
    `对手方项目：${plan.counterPartyId}`,
    `删除现金流：id=${plan.cashFlowId}，交易日期=${plan.dealDate}，金额=${plan.dealAmt}`,
    "警告：删除不可逆；删除后复读确认该 id 消失且其余记录数量不变。",
  ];
  if (plan.mode === "dry-run") {
    lines.push("结果：仅预览，未发送写请求。确认无误后加 --apply 执行删除。");
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function verifyCashFlowDelete(
  config: InvestConfig,
  counterPartyId: string,
  deletedId: number,
  previousCount: number,
): Promise<void> {
  const records = await fetchAllCashFlow(config, counterPartyId);
  if (records.some((record) => record.id === deletedId)) {
    throw new Error(`写入响应成功但复读校验失败：id=${deletedId} 仍存在，请人工检查`);
  }
  if (records.length !== previousCount - 1) {
    throw new Error(`复读校验失败：项目 ${counterPartyId} 记录数 ${previousCount} → ${records.length}（预期减 1），可能误删其他记录，请人工检查`);
  }
}

/** 按 id 删除现金流记录（deleteInvestorCashFlow）；默认 dry-run，--apply 才执行。--expect-date 并发保护。 */
export async function runCashFlowDelete(config: InvestConfig, options: {
  counterPartyId: string;
  cashFlowId: number;
  expectDate?: string;
  apply?: boolean;
}): Promise<void> {
  const counterPartyId = options.counterPartyId.trim();
  if (!counterPartyId) throw new Error("--counter-party-id 不能为空");

  // 1) 删除前读取当前列表，确认 id 存在且归属该项目，--expect-date 一致才继续。
  const records = await fetchAllCashFlow(config, counterPartyId);
  const target = findCashFlowById(records, counterPartyId, options.cashFlowId);
  if (options.expectDate && String(target.dealDate ?? "") !== options.expectDate) {
    throw new Error(`并发校验失败：id=${options.cashFlowId} 当前交易日期为“${target.dealDate ?? "（空）"}”，不是“${options.expectDate}”`);
  }
  const plan = createCashFlowDeletePlan(target, counterPartyId, options.apply === true);
  printCashFlowDeletePlan(plan);
  if (!options.apply) return;

  // 2) 按 id 删除，3) 复读确认消失且总数恰好减一。
  await deleteInvestorCashFlow(config, plan.cashFlowId);
  await verifyCashFlowDelete(config, counterPartyId, plan.cashFlowId, records.length);
  process.stdout.write(`结果：现金流删除成功，已复读确认 id=${plan.cashFlowId} 已移除且其余记录未受影响。\n`);
}
