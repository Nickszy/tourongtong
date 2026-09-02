import { deleteValuationById, extractValuationList, fetchValuationDetail, listValuations, saveValuation } from "../api/endpoints.js";
import type { ValuationAddPlan, ValuationDeletePlan, ValuationRecord, ValuationUpdatePlan } from "../api/types.js";
import type { Column, OutputFormat } from "../output.js";
import { printResult } from "../output.js";
import type { InvestConfig } from "../config.js";

/** 估值方式编码字典（来源：ims_cash_flow… 无关，取自数据库表 valuation_method 字段注释）。 */
export const VALUATION_METHODS: Record<number, string> = {
  1: "可比公司法",
  2: "上市公司",
  3: "新一轮融资",
  4: "自定义估值",
  5: "现金流折现",
};

/** 把估值方式编码映射为中文；未知编码原样返回，空值返回空串。 */
export function formatValuationMethod(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const code = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(code)) return String(value);
  return VALUATION_METHODS[code] ?? String(value);
}

const COLUMNS: Column[] = [
  { header: "估值日期", keys: ["valuedDate"] },
  { header: "估值方法", keys: ["valuationMethod"] },
  { header: "融资轮次", keys: ["fundingRound"] },
  { header: "公司估值(万)", keys: ["companyValuation"] },
  { header: "项目估值(万)", keys: ["projectValuation"] },
  { header: "投前估值(万)", keys: ["preValuation"] },
  { header: "持股比例(%)", keys: ["shareHoldingRatio"] },
  { header: "领投", keys: ["isLeadInstructor"] },
  { header: "联合投资方", keys: ["coInvestorName"] },
  { header: "更新时间", keys: ["updateTime"] },
];

export async function runValuationList(config: InvestConfig, options: {
  projectNo: string;
  page: number;
  pageSize: number;
  output: OutputFormat;
}): Promise<void> {
  const data = await listValuations(config, {
    projectNo: options.projectNo,
    pageNo: options.page,
    pageSize: options.pageSize,
  });

  // 仅对 table/csv 展示层做编码→中文映射；json 输出用 raw（原始数据）保持编码不变。
  const records = extractValuationList(data).map((record) => ({
    ...record,
    valuationMethod: formatValuationMethod(record.valuationMethod),
  }));

  printResult({
    format: options.output,
    headers: COLUMNS.map((column) => column.header),
    columns: COLUMNS,
    records: records as unknown as Record<string, unknown>[],
    total: typeof data.total === "number" ? data.total : null,
    raw: data,
  });
}

// ---------- 估值修改（IMPV0002，安全写操作） ----------

/** 归一化金额字符串用于比较："25000.00"、"25000.0"、"25000" 视为相等。 */
export function normalizeAmount(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value).trim().replace(/,/g, "");
  if (!text) return "";
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return text;
  return String(parsed);
}

/** 从该项目全部估值记录中按估值日期精确定位唯一一条。 */
export function findValuationByDate(
  records: ValuationRecord[],
  projectNo: string,
  valuedDate: string,
): ValuationRecord {
  const matches = records.filter((record) => record.valuedDate === valuedDate);
  if (matches.length === 0) {
    throw new Error(`项目 ${projectNo} 没有估值日期为 ${valuedDate} 的记录，拒绝继续`);
  }
  if (matches.length > 1) {
    const ids = matches.map((record) => record.id).join("、");
    throw new Error(`估值日期 ${valuedDate} 匹配到 ${matches.length} 条记录（id：${ids}），拒绝继续——IMPV0002 无法按主键定位`);
  }
  const record = matches[0];
  if (!record) throw new Error(`项目 ${projectNo} 没有估值日期为 ${valuedDate} 的记录`);
  return record;
}

/** 构造修改计划：校验当前公司估值与 --from 一致（并发保护），其余字段保持原值。 */
export function createValuationUpdatePlan(
  record: ValuationRecord,
  projectNo: string,
  from: string,
  to: string,
  fromProjectValuation: string | undefined,
  toProjectValuation: string | undefined,
  apply: boolean,
): ValuationUpdatePlan {
  const expected = normalizeAmount(from);
  const replacementRaw = String(to).trim().replace(/,/g, "");
  if (!replacementRaw || !Number.isFinite(Number(replacementRaw))) {
    throw new Error(`--to 不是有效金额：${to}`);
  }
  const replacement = normalizeAmount(replacementRaw);
  const current = normalizeAmount(record.companyValuation);
  if (!expected || expected !== current) {
    throw new Error(
      `公司估值并发校验失败：项目 ${projectNo} 估值日期 ${record.valuedDate} 当前为“${record.companyValuation ?? "（空）"}”，不是“${from}”`,
    );
  }
  if (replacement === current) {
    throw new Error("--from 与 --to 数值相同，无需修改");
  }
  const currentProjectValuation = normalizeAmount(record.projectValuation);
  const expectedProjectValuation = normalizeAmount(fromProjectValuation);
  if (!expectedProjectValuation || expectedProjectValuation !== currentProjectValuation) {
    throw new Error(`项目估值并发校验失败：项目 ${projectNo} 估值日期 ${record.valuedDate} 当前为“${record.projectValuation ?? "（空）"}”，不是“${fromProjectValuation}”`);
  }
  const projectValuationRaw = String(toProjectValuation ?? "").trim().replace(/,/g, "");
  if (!projectValuationRaw || !Number.isFinite(Number(projectValuationRaw))) {
    throw new Error("缺少有效 --project-valuation：公司估值与项目估值的权威公式/计算接口尚未确认，必须明确提供目标项目估值，拒绝猜测或静默保留旧值");
  }
  const projectValuationTo = normalizeAmount(projectValuationRaw);
  return {
    mode: apply ? "apply" : "dry-run",
    projectNo,
    valuationId: record.id ?? -1,
    valuedDate: record.valuedDate ?? "",
    valuationMethod: String(record.valuationMethod ?? ""),
    companyValuationFrom: expected,
    companyValuationTo: replacement,
    projectValuationFrom: currentProjectValuation,
    projectValuationTo,
    projectValuationSource: "user-input",
  };
}

/** 把已校验的记录 + 新公司估值组装成 IMPV0002 请求体（带 id=更新；除公司估值外全部取服务器当前值）。 */
export function buildValuationSaveBody(
  record: ValuationRecord,
  newCompanyValuation: string,
  newProjectValuation: string,
): Parameters<typeof saveValuation>[1] {
  const requiredText = (value: unknown, field: string): string => {
    const text = value === null || value === undefined ? "" : String(value).trim();
    if (!text) throw new Error(`估值记录缺少 ${field}，无法构造覆盖式请求，拒绝写入`);
    return text;
  };
  const requiredNumber = (value: unknown, field: string): number => {
    if (value === null || value === undefined || String(value).trim() === "") {
      throw new Error(`估值记录缺少 ${field}，无法构造全字段请求，拒绝写入`);
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) throw new Error(`估值记录 ${field} 不是有效数字，拒绝写入`);
    return parsed;
  };
  const optText = (value: unknown): string => (value === null || value === undefined ? "" : String(value));
  if (record.id === null || record.id === undefined) {
    throw new Error("估值记录缺少 id，无法按主键更新（IMPV0002 无 id 会变成新增），拒绝写入");
  }
  return {
    id: record.id,
    valuedDate: requiredText(record.valuedDate, "估值日期(valuedDate)"),
    projectNo: requiredText(record.projectNo, "项目编号(projectNo)"),
    valuationMethod: requiredText(record.valuationMethod, "估值方法(valuationMethod)"),
    currency: requiredText(record.currency, "币种(currency)"),
    fundingRound: optText(record.fundingRound),
    companyValuation: newCompanyValuation,
    shareHoldingRatio: optText(record.shareHoldingRatio),
    projectValuation: newProjectValuation,
    liquidityDiscount: requiredNumber(record.liquidityDiscount, "流动性折扣(liquidityDiscount)"),
    majorShareholder: optText(record.majorShareholder),
    isLeadInstructor: requiredNumber(record.isLeadInstructor, "是否领投(isLeadInstructor)"),
    coInvestorName: optText(record.coInvestorName),
    isValuationAdjustmentTriggered: (record.isValuationAdjustmentTriggered ?? null) as number | string | null,
    preValuation: String(record.preValuation ?? ""),
    realizedProfit: optText(record.realizedProfit),
    netBookValue: optText(record.netBookValue),
    remark: String(record.remark ?? ""),
  };
}

function printValuationPlan(plan: ValuationUpdatePlan): void {
  const lines = [
    `模式：${plan.mode}`,
    `项目编号：${plan.projectNo}`,
    `估值记录：id=${plan.valuationId}，估值日期=${plan.valuedDate}`,
    `公司估值(万)：${plan.companyValuationFrom} → ${plan.companyValuationTo}`,
    `项目估值(万)：${plan.projectValuationFrom || "（空）"} → ${plan.projectValuationTo}（依据：明确输入；CLI 未猜公式）`,
    `其余字段：保持估值详情当前值不变（估值方法/持股比例/币种/备注等）`,
  ];
  if (plan.mode === "dry-run") {
    lines.push("结果：仅预览，未发送写请求。确认无误后加 --apply 执行写入。");
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function fetchCompleteValuations(config: InvestConfig, projectNo: string): Promise<ValuationRecord[]> {
  const { fetchCompletePages } = await import("../api/client.js");
  return fetchCompletePages({
    pageSize: 100,
    fetchPage: async (pageNo, pageSize) => {
      const data = await listValuations(config, { projectNo, pageNo, pageSize });
      return { records: extractValuationList(data), total: typeof data.total === "number" ? data.total : null };
    },
  });
}

/** 写后复读：按 id 读取详情，确认两个估值字段，并断言关键保护字段未漂移。 */
async function verifyValuationUpdate(
  config: InvestConfig,
  before: ValuationRecord,
  plan: ValuationUpdatePlan,
): Promise<void> {
  const detail = await fetchValuationDetail(config, plan.valuationId);
  const record = (detail.data ?? detail) as ValuationRecord;
  if (record.id !== plan.valuationId) throw new Error(`复读校验失败：详情 id=${record.id ?? "空"}，预期 ${plan.valuationId}`);
  if (normalizeAmount(record.companyValuation) !== normalizeAmount(plan.companyValuationTo)) {
    throw new Error(`写入响应成功但复读校验失败：公司估值仍为“${record.companyValuation ?? "（空）"}”`);
  }
  if (normalizeAmount(record.projectValuation) !== normalizeAmount(plan.projectValuationTo)) {
    throw new Error(`写入响应成功但复读校验失败：项目估值为“${record.projectValuation ?? "（空）"}”，预期“${plan.projectValuationTo}”`);
  }
  for (const field of ["valuedDate", "valuationMethod", "projectNo", "currency", "fundingRound", "shareHoldingRatio", "liquidityDiscount"] as const) {
    if (String(record[field] ?? "") !== String(before[field] ?? "")) {
      throw new Error(`复读校验失败：保护字段 ${field} 从“${before[field] ?? "（空）"}”漂移为“${record[field] ?? "（空）"}”`);
    }
  }
}

export async function runValuationUpdate(config: InvestConfig, options: {
  projectNo: string;
  valuedDate: string;
  from: string;
  to: string;
  fromProjectValuation?: string;
  projectValuation?: string;
  apply?: boolean;
}): Promise<void> {
  const projectNo = options.projectNo.trim();
  if (!projectNo) throw new Error("--project-no 不能为空");
  const valuedDate = options.valuedDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valuedDate)) {
    throw new Error(`--valued-date 日期格式应为 yyyy-MM-dd，收到：${valuedDate}`);
  }

  // 1) 完整读取列表并按日期唯一定位，再按 id 拉详情作为并发与全字段基线。
  const records = await fetchCompleteValuations(config, projectNo);
  const summary = findValuationByDate(records, projectNo, valuedDate);
  if (!summary.id) throw new Error("估值列表记录缺少 id，无法读取详情，拒绝写入");
  const detailData = await fetchValuationDetail(config, summary.id);
  const record = (detailData.data ?? detailData) as ValuationRecord;
  if (record.id !== summary.id || String(record.projectNo ?? "") !== projectNo) {
    throw new Error(`估值详情归属不一致（id=${record.id ?? "空"}, projectNo=${record.projectNo ?? "空"}），拒绝写入`);
  }

  // 2) 两个估值字段并发校验 + 组装计划；项目估值必须明确输入，CLI 不猜公式。
  const plan = createValuationUpdatePlan(
    record,
    projectNo,
    options.from,
    options.to,
    options.fromProjectValuation,
    options.projectValuation,
    options.apply === true,
  );
  printValuationPlan(plan);
  if (!options.apply) return;

  // 3) 正式执行前再次按 id 读取详情，任何并发漂移都要求生成新预览并重新确认。
  const freshData = await fetchValuationDetail(config, plan.valuationId);
  const fresh = (freshData.data ?? freshData) as ValuationRecord;
  for (const field of ["valuedDate", "companyValuation", "projectValuation", "valuationMethod", "projectNo"] as const) {
    if (String(fresh[field] ?? "") !== String(record[field] ?? "")) {
      throw new Error(`正式执行前并发校验失败：${field} 已从“${record[field] ?? "（空）"}”变为“${fresh[field] ?? "（空）"}”，请重新预览并确认`);
    }
  }

  // 4) 全字段保存，仅替换本次获批的公司估值和项目估值。
  const body = buildValuationSaveBody(fresh, plan.companyValuationTo, plan.projectValuationTo);
  await saveValuation(config, body);

  // 5) 按 id 复读两个估值字段及保护字段。
  await verifyValuationUpdate(config, fresh, plan);
  process.stdout.write(`结果：估值修改成功，已按 id=${plan.valuationId} 复读确认公司估值“${plan.companyValuationTo}”、项目估值“${plan.projectValuationTo}”。\n`);
}

// ---------- 估值新增（IMPV0002 无 id = 新增，安全写操作） ----------

/** 新增前定位检查：同日期不允许已有任何记录（服务端同日期同方法会拒绝，提前 fail-fast 并提示复用 update）。 */
function assertDateAvailable(records: ValuationRecord[], projectNo: string, valuedDate: string): void {
  const sameDate = records.filter((record) => record.valuedDate === valuedDate);
  if (sameDate.length > 0) {
    const ids = sameDate.map((record) => record.id).join("、");
    throw new Error(`项目 ${projectNo} 已存在估值日期 ${valuedDate} 的记录（id：${ids}），不能新增；如需修改请用 valuation update`);
  }
}

export function createValuationAddPlan(
  records: ValuationRecord[],
  projectNo: string,
  valuedDate: string,
  valuationMethod: string,
  companyValuation: string,
  projectValuation: string | undefined,
  apply: boolean,
): ValuationAddPlan {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valuedDate)) {
    throw new Error(`估值日期格式应为 yyyy-MM-dd，收到：${valuedDate}`);
  }
  const methodCode = String(valuationMethod).trim();
  if (!(methodCode in VALUATION_METHODS)) {
    throw new Error(`估值方法编码非法：${valuationMethod}（可选：${Object.entries(VALUATION_METHODS).map(([code, name]) => `${code}=${name}`).join("，")}）`);
  }
  const amountRaw = String(companyValuation).trim().replace(/,/g, "");
  if (!amountRaw || !Number.isFinite(Number(amountRaw))) {
    throw new Error(`--company-valuation 不是有效金额：${companyValuation}`);
  }
  const amount = normalizeAmount(amountRaw);
  const projectAmountRaw = String(projectValuation ?? "").trim().replace(/,/g, "");
  if (!projectAmountRaw || !Number.isFinite(Number(projectAmountRaw))) {
    throw new Error("缺少有效 --project-valuation：项目估值不能从公司估值和持股比例安全推导，新增估值已失败关闭");
  }
  const projectAmount = normalizeAmount(projectAmountRaw);
  assertDateAvailable(records, projectNo, valuedDate);
  return {
    mode: apply ? "apply" : "dry-run",
    projectNo,
    valuedDate,
    valuationMethod: methodCode,
    companyValuation: amount,
    projectValuation: projectAmount,
    projectValuationSource: "user-input",
  };
}

function printValuationAddPlan(plan: ValuationAddPlan): void {
  const lines = [
    `模式：${plan.mode}`,
    `项目编号：${plan.projectNo}`,
    `新增估值：日期=${plan.valuedDate}，方法=${plan.valuationMethod}（${VALUATION_METHODS[Number(plan.valuationMethod)] ?? plan.valuationMethod}）`,
    `公司估值(万)：${plan.companyValuation}`,
    `项目估值(万)：${plan.projectValuation}（依据：明确输入；CLI 未猜公式）`,
    "其余字段：按已确认的新建契约提交；写后按新 id 复读两个估值字段。",
  ];
  if (plan.mode === "dry-run") {
    lines.push("结果：仅预览，未发送写请求。确认无误后加 --apply 执行写入。");
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function verifyValuationAdd(
  config: InvestConfig,
  projectNo: string,
  valuedDate: string,
  expectedCompanyValuation: string,
  expectedProjectValuation: string,
): Promise<number> {
  const matches = (await fetchCompleteValuations(config, projectNo)).filter((record) => record.valuedDate === valuedDate);
  if (matches.length !== 1) {
    throw new Error(`复读校验失败：估值日期 ${valuedDate} 现有 ${matches.length} 条记录（预期 1 条），请人工检查`);
  }
  const summary = matches[0];
  if (!summary?.id) throw new Error("复读校验失败：新增记录缺少 id");
  const detailData = await fetchValuationDetail(config, summary.id);
  const record = (detailData.data ?? detailData) as ValuationRecord;
  if (normalizeAmount(record.companyValuation) !== normalizeAmount(expectedCompanyValuation)) {
    throw new Error(`写入响应成功但复读校验失败：公司估值为“${record.companyValuation ?? "（空）"}”`);
  }
  if (normalizeAmount(record.projectValuation) !== normalizeAmount(expectedProjectValuation)) {
    throw new Error(`写入响应成功但复读校验失败：项目估值为“${record.projectValuation ?? "（空）"}”`);
  }
  return summary.id;
}

/** 新增估值记录（IMPV0002 无 id = 新增）；默认 dry-run，--apply 才写入。 */
export async function runValuationAdd(config: InvestConfig, options: {
  projectNo: string;
  valuedDate: string;
  valuationMethod: string;
  companyValuation: string;
  projectValuation?: string;
  apply?: boolean;
}): Promise<void> {
  const projectNo = options.projectNo.trim();
  if (!projectNo) throw new Error("--project-no 不能为空");
  const valuedDate = options.valuedDate.trim();

  // 1) 读取现有估值，确认目标日期可用（避免撞已有记录）。
  const records = await fetchCompleteValuations(config, projectNo);
  const plan = createValuationAddPlan(records, projectNo, valuedDate, options.valuationMethod, options.companyValuation, options.projectValuation, options.apply === true);
  printValuationAddPlan(plan);
  if (!options.apply) return;

  // 2) 新增（无 id）。
  await saveValuation(config, {
    id: null,
    valuedDate: plan.valuedDate,
    projectNo,
    valuationMethod: plan.valuationMethod,
    currency: "1",
    fundingRound: "",
    companyValuation: plan.companyValuation,
    shareHoldingRatio: "",
    projectValuation: plan.projectValuation,
    liquidityDiscount: 0,
    isLeadInstructor: 0,
    isValuationAdjustmentTriggered: null,
    preValuation: "",
    remark: "",
  });

  // 3) 写后复读：日期唯一 + 金额一致，返回新 id。
  const newId = await verifyValuationAdd(config, projectNo, plan.valuedDate, plan.companyValuation, plan.projectValuation);
  process.stdout.write(`结果：估值新增成功，已按 id=${newId} 复读确认公司估值和项目估值。\n`);
}

// ---------- 估值详情（IMPV0003 按 id 查详情，只读） ----------

/** 按 id 读取单条估值详情（IMPV0003 实测为只读详情接口，不是删除）。 */
export async function runValuationDetail(config: InvestConfig, options: {
  projectNo: string;
  valuationId: number;
  output?: "table" | "json" | "csv";
}): Promise<void> {
  const projectNo = options.projectNo.trim();
  if (!projectNo) throw new Error("--project-no 不能为空");
  if (!Number.isInteger(options.valuationId) || options.valuationId <= 0) {
    throw new Error(`--valuation-id 应为正整数，收到：${options.valuationId}`);
  }
  // 先确认该 id 属于该项目，避免跨项目误读。
  const records = await fetchCompleteValuations(config, projectNo);
  if (!records.some((record) => record.id === options.valuationId)) {
    throw new Error(`项目 ${projectNo} 下没有 id=${options.valuationId} 的估值记录，拒绝读取`);
  }
  const detail = await fetchValuationDetail(config, options.valuationId);
  const record = (detail.data ?? detail) as ValuationRecord;
  process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
}

// ---------- 估值删除（IMPV0004 按 id 删除，高危不可逆） ----------

export function createValuationDeletePlan(
  record: ValuationRecord,
  projectNo: string,
  apply: boolean,
): ValuationDeletePlan {
  if (!record.id) throw new Error("目标估值记录缺少 id，拒绝删除");
  return {
    mode: apply ? "apply" : "dry-run",
    projectNo,
    valuationId: record.id,
    valuedDate: record.valuedDate ?? "",
    companyValuation: record.companyValuation ?? "",
  };
}

function printValuationDeletePlan(plan: ValuationDeletePlan): void {
  const lines = [
    `模式：${plan.mode}`,
    `项目编号：${plan.projectNo}`,
    `删除估值：id=${plan.valuationId}，日期=${plan.valuedDate}，公司估值(万)=${plan.companyValuation}`,
    "警告：IMPV0004 删除不可逆；删除后复读确认该 id 消失且其余记录数量不变。",
  ];
  if (plan.mode === "dry-run") {
    lines.push("结果：仅预览，未发送写请求。确认无误后加 --apply 执行删除。");
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function verifyValuationDelete(config: InvestConfig, projectNo: string, deletedId: number, previousCount: number): Promise<void> {
  const records = await fetchCompleteValuations(config, projectNo);
  if (records.some((record) => record.id === deletedId)) {
    throw new Error(`写入响应成功但复读校验失败：id=${deletedId} 仍存在，请人工检查`);
  }
  if (records.length !== previousCount - 1) {
    throw new Error(`复读校验失败：项目 ${projectNo} 记录数 ${previousCount} → ${records.length}（预期减 1），可能误删其他记录，请人工检查`);
  }
}

/** 按 id 删除估值记录（IMPV0004）；默认 dry-run，--apply 才执行。--expect-date 与该记录估值日期不一致时拒绝（并发保护）。 */
export async function runValuationDelete(config: InvestConfig, options: {
  projectNo: string;
  valuationId: number;
  expectDate?: string;
  apply?: boolean;
}): Promise<void> {
  const projectNo = options.projectNo.trim();
  if (!projectNo) throw new Error("--project-no 不能为空");
  if (!Number.isInteger(options.valuationId) || options.valuationId <= 0) {
    throw new Error(`--valuation-id 应为正整数，收到：${options.valuationId}`);
  }

  // 1) 删除前读取当前列表，确认 id 存在且归属该项目，--expect-date 一致才继续。
  const records = await fetchCompleteValuations(config, projectNo);
  const target = records.find((record) => record.id === options.valuationId);
  if (!target) {
    throw new Error(`项目 ${projectNo} 下没有 id=${options.valuationId} 的估值记录，拒绝删除（请先用 valuation list 核对）`);
  }
  if (options.expectDate && target.valuedDate !== options.expectDate) {
    throw new Error(`并发校验失败：id=${options.valuationId} 当前估值日期为“${target.valuedDate ?? "（空）"}”，不是“${options.expectDate}”`);
  }
  const plan = createValuationDeletePlan(target, projectNo, options.apply === true);
  printValuationDeletePlan(plan);
  if (!options.apply) return;

  // 2) 按 id 删除（IMPV0004），3) 复读确认消失且总数恰好减一。
  await deleteValuationById(config, plan.valuationId);
  await verifyValuationDelete(config, projectNo, plan.valuationId, records.length);
  process.stdout.write(`结果：估值删除成功，已复读确认 id=${plan.valuationId} 已移除且其余记录未受影响。\n`);
}
