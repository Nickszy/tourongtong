import { extractValuationList, listValuations, saveValuation } from "../api/endpoints.js";
import type { ValuationRecord, ValuationUpdatePlan } from "../api/types.js";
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
  return {
    mode: apply ? "apply" : "dry-run",
    projectNo,
    valuationId: record.id ?? -1,
    valuedDate: record.valuedDate ?? "",
    from: expected,
    to: replacement,
  };
}

/** 把已校验的记录 + 新公司估值组装成 IMPV0002 请求体（带 id=更新；除公司估值外全部取服务器当前值）。 */
export function buildValuationSaveBody(record: ValuationRecord, newCompanyValuation: string): Parameters<typeof saveValuation>[1] {
  const requiredText = (value: unknown, field: string): string => {
    const text = value === null || value === undefined ? "" : String(value).trim();
    if (!text) throw new Error(`估值记录缺少 ${field}，无法构造覆盖式请求，拒绝写入`);
    return text;
  };
  const num = (value: unknown, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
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
    currency: String(record.currency ?? "1"),
    fundingRound: String(record.fundingRound ?? ""),
    companyValuation: newCompanyValuation,
    shareHoldingRatio: String(record.shareHoldingRatio ?? ""),
    projectValuation: String(record.projectValuation ?? ""),
    liquidityDiscount: num(record.liquidityDiscount, 0),
    majorShareholder: optText(record.majorShareholder),
    isLeadInstructor: num(record.isLeadInstructor, 0),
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
    `公司估值(万)：${plan.from} → ${plan.to}`,
    `其余字段：保持服务器当前值不变（估值方法/项目估值/持股比例/币种/备注等）`,
  ];
  if (plan.mode === "dry-run") {
    lines.push("结果：仅预览，未发送写请求。确认无误后加 --apply 执行写入。");
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

/** 写后复读：确认目标字段已更新，且没有出现同日期重复记录。 */
async function verifyValuationUpdate(
  config: InvestConfig,
  projectNo: string,
  valuedDate: string,
  to: string,
): Promise<void> {
  const data = await listValuations(config, { projectNo, pageNo: 1, pageSize: 100 });
  const records = extractValuationList(data);
  const sameDate = records.filter((record) => record.valuedDate === valuedDate);
  if (sameDate.length !== 1) {
    throw new Error(`复读校验失败：估值日期 ${valuedDate} 现有 ${sameDate.length} 条记录（预期 1 条），可能产生重复数据，请人工检查`);
  }
  const record = sameDate[0];
  if (record && normalizeAmount(record.companyValuation) !== normalizeAmount(to)) {
    throw new Error(`写入响应成功但复读校验失败：公司估值仍为“${record.companyValuation ?? "（空）"}”`);
  }
}

export async function runValuationUpdate(config: InvestConfig, options: {
  projectNo: string;
  valuedDate: string;
  from: string;
  to: string;
  apply?: boolean;
}): Promise<void> {
  const projectNo = options.projectNo.trim();
  if (!projectNo) throw new Error("--project-no 不能为空");
  const valuedDate = options.valuedDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valuedDate)) {
    throw new Error(`--valued-date 日期格式应为 yyyy-MM-dd，收到：${valuedDate}`);
  }

  // 1) 读取该项目全部估值，按日期精确定位唯一记录（IMPV0002 无主键参数，只能按业务键定位）。
  const data = await listValuations(config, { projectNo, pageNo: 1, pageSize: 100 });
  const record = findValuationByDate(extractValuationList(data), projectNo, valuedDate);

  // 2) 并发校验 + 组装计划。
  const plan = createValuationUpdatePlan(record, projectNo, options.from, options.to, options.apply === true);
  printValuationPlan(plan);
  if (!options.apply) return;

  // 3) 覆盖式保存：除公司估值外全部字段取服务器当前值。
  const body = buildValuationSaveBody(record, plan.to);
  await saveValuation(config, body);

  // 4) 写后复读：字段已更新 + 无同日期重复。
  await verifyValuationUpdate(config, projectNo, plan.valuedDate, plan.to);
  process.stdout.write(`结果：估值修改成功，已复读确认估值日期 ${plan.valuedDate} 唯一且公司估值为“${plan.to}”。\n`);
}
