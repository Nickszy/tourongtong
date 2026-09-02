import { fetchCompletePages } from "../api/client.js";
import { deleteProjectInfoByIds, extractProjectList, fetchDirectProjectFormModel, getSubProjectInfo, pageDirectImsProject, saveDirectProjectForm } from "../api/endpoints.js";
import { PROJECT_NAME_KEYS } from "../api/types.js";
import type { ProfileFieldChange, ProfileUpdatePlan, ProjectCreatePlan, ProjectDeletePlan, ProjectRenamePlan, ProjectRenameSnapshot, SubProjectInfoData } from "../api/types.js";
import type { Column, OutputFormat } from "../output.js";
import { printResult } from "../output.js";
import type { InvestConfig } from "../config.js";

const COLUMNS: Column[] = [
  { header: "项目编号", keys: ["projectNo", "project_no", "project.no"] },
  { header: "项目名称", keys: ["projectName", "project_name", "name"] },
  { header: "被投企业", keys: ["companyName", "company_name", "companyFullName", "company_full_name"] },
  { header: "项目流程", keys: ["projectFlow", "project_flow", "flowName"] },
  { header: "项目进度", keys: ["projectProgress", "project_progress", "progressName"] },
  { header: "项目负责人", keys: ["projectChargeName", "project_charge_name", "projectMember", "chargeName"] },
  { header: "更新时间", keys: ["updateTime", "update_time", "updateDate"] },
];

export async function runProjectList(config: InvestConfig, options: {
  page: number;
  pageSize: number;
  projectName?: string;
  companyName?: string;
  projectFlow?: string;
  projectProgress?: string;
  projectMember?: string;
  output: OutputFormat;
}): Promise<void> {
  const data = await pageDirectImsProject(config, {
    pageNo: options.page,
    pageSize: options.pageSize,
    projectName: options.projectName,
    companyName: options.companyName,
    projectFlow: options.projectFlow,
    projectProgress: options.projectProgress,
    projectMember: options.projectMember,
  });

  const records = extractProjectList(data);

  printResult({
    format: options.output,
    headers: COLUMNS.map((column) => column.header),
    columns: COLUMNS,
    records,
    total: typeof data.total === "number" ? data.total : null,
    raw: data,
  });

  if (options.output === "table" && records.length === 0) {
    process.stdout.write("提示：未识别到列表字段。可加 --output json 查看原始响应确认字段名。\n");
  }
}

const PROJECT_NO_KEYS = ["projectNo", "project_no"] as const;
const PROJECT_LIST_NAME_KEYS = ["projectName", "project_name", "name"] as const;
const COMPANY_NAME_KEYS = ["companyName", "company_name", "companyFullName", "company_full_name"] as const;

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

export function createProjectRenameSnapshot(
  records: Record<string, unknown>[],
  projectNo: string,
): ProjectRenameSnapshot {
  const matches = records.filter((record) => firstString(record, PROJECT_NO_KEYS) === projectNo);
  if (matches.length === 0) {
    throw new Error(`未找到项目编号 ${projectNo}`);
  }
  if (matches.length !== 1) {
    throw new Error(`项目编号 ${projectNo} 匹配到 ${matches.length} 条记录，拒绝继续`);
  }

  const record = matches[0];
  if (!record) throw new Error(`未找到项目编号 ${projectNo}`);
  const projectName = firstString(record, PROJECT_LIST_NAME_KEYS);
  if (!projectName) {
    throw new Error(`项目编号 ${projectNo} 缺少项目名称，拒绝继续`);
  }

  return {
    projectNo,
    projectName,
    companyName: firstString(record, COMPANY_NAME_KEYS),
    raw: record,
  };
}

export function createProjectRenameSnapshotFromDetail(
  data: SubProjectInfoData,
  projectNo: string,
): ProjectRenameSnapshot {
  const info = data.imSubProjectInfo;
  if (!info || typeof info !== "object") {
    throw new Error(`项目编号 ${projectNo} 的详情缺少 imSubProjectInfo，拒绝继续`);
  }
  if (typeof info.projectNo === "string" && info.projectNo && info.projectNo !== projectNo) {
    throw new Error(`详情项目编号不一致：期望 ${projectNo}，收到 ${info.projectNo}`);
  }
  const projectName =
    typeof info.subProjectName === "string" && info.subProjectName.trim()
      ? info.subProjectName
      : undefined;
  if (!projectName) {
    throw new Error(`项目编号 ${projectNo} 的详情缺少 subProjectName，拒绝继续`);
  }
  return {
    projectNo,
    projectName,
    companyName:
      typeof info.projectFullName === "string" && info.projectFullName.trim()
        ? info.projectFullName
        : undefined,
    raw: info,
  };
}

export function createProjectRenamePlan(
  snapshot: ProjectRenameSnapshot,
  from: string,
  to: string,
  apply: boolean,
): ProjectRenamePlan {
  const expected = from.trim();
  const replacement = to.trim();
  if (!expected) throw new Error("--from 不能为空");
  if (!replacement) throw new Error("--to 不能为空");
  if (expected === replacement) throw new Error("--from 与 --to 相同，无需修改");
  if (snapshot.projectName !== expected) {
    throw new Error(
      `旧名称校验失败：项目 ${snapshot.projectNo} 当前为“${snapshot.projectName}”，不是“${expected}”`,
    );
  }

  return {
    mode: apply ? "apply" : "dry-run",
    projectNo: snapshot.projectNo,
    from: expected,
    to: replacement,
    companyName: snapshot.companyName,
    changes: [{ field: "projectName", from: expected, to: replacement }],
  };
}

function printRenamePlan(plan: ProjectRenamePlan): void {
  const lines = [
    `模式：${plan.mode}`,
    `项目编号：${plan.projectNo}`,
    `项目名称：${plan.from} → ${plan.to}`,
    `被投企业：${plan.companyName ?? "（未返回）"}（保持不变）`,
  ];
  if (plan.mode === "dry-run") {
    lines.push("结果：仅预览，未发送写请求。确认无误且接口契约已验证后再加 --apply。");
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

function createRenamedFormJson(formJsonData: Record<string, unknown> | null | undefined, from: string, to: string): Record<string, unknown> {
  if (!formJsonData || typeof formJsonData !== "object" || Array.isArray(formJsonData)) {
    throw new Error("详情表单未返回完整 formJsonData，拒绝写入");
  }

  const formJson = { ...formJsonData };
  const missingKeys = PROJECT_NAME_KEYS.filter((key) => !(key in formJson));
  if (missingKeys.length > 0) {
    throw new Error(`详情表单缺少项目名称绑定字段 ${missingKeys.join("、")}，拒绝写入`);
  }

  const mismatchedKeys = PROJECT_NAME_KEYS.filter((key) => formJson[key] !== from);
  if (mismatchedKeys.length > 0) {
    const actual = mismatchedKeys.map((key) => `${key}=“${String(formJson[key])}”`).join("；");
    throw new Error(`表单名称并发校验失败：${actual}，不是“${from}”`);
  }

  for (const key of PROJECT_NAME_KEYS) formJson[key] = to;
  return formJson;
}

export async function runProjectRename(config: InvestConfig, options: {
  projectNo: string;
  from: string;
  to: string;
  apply?: boolean;
}): Promise<void> {
  const projectNo = options.projectNo.trim();
  if (!projectNo) throw new Error("--project-no 不能为空");

  const data = await getSubProjectInfo(config, { projectNo });
  const snapshot = createProjectRenameSnapshotFromDetail(data, projectNo);
  const plan = createProjectRenamePlan(snapshot, options.from, options.to, options.apply === true);
  printRenamePlan(plan);

  if (!options.apply) return;

  // 生产网页端 direct-project-detail 的保存契约：
  // 1) /model/form 返回完整 formJsonData；2) /saveData 回传完整 formJson。
  // 严格读取该基线，双键并发校验后只替换项目简称，禁止猜测/构造局部 payload。
  const formModel = await fetchDirectProjectFormModel(config, { projectNo });
  const formJson = createRenamedFormJson(formModel.formJsonData, plan.from, plan.to);
  await saveDirectProjectForm(config, { projectNo, formJson });

  // 写后复读，确认两个落库字段均为目标名称；失败则明确提示，而非误报成功。
  const verified = await fetchDirectProjectFormModel(config, { projectNo });
  const verifiedFormJson = verified.formJsonData;
  const failedKeys = PROJECT_NAME_KEYS.filter((key) => verifiedFormJson?.[key] !== plan.to);
  if (failedKeys.length > 0) {
    const actual = failedKeys.map((key) => `${key}=“${String(verifiedFormJson?.[key])}”`).join("；");
    throw new Error(`写入响应成功但复读校验失败：${actual}`);
  }

  process.stdout.write(`结果：改名成功，已复读确认两个项目简称字段均为“${plan.to}”。\n`);
}

// ---------- 项目概况补齐（安全写操作） ----------

/**
 * 云深处科技的已核实概况信息。
 * 仅包含用户确认、公开信息与表单字典均已确认的字段；枚举含义未确认的企业阶段、专精特新和来源渠道不在此命令中写入。
 */
export const YUNSHENCHU_PROFILE_VALUES = {
  establishDate: "2017-11-28",
  registeredCapital: "37800.00",
  place: ["33", "3301", "330106"],
  industry: ["16", "17", "05"],
  mainOperations: "四足机器人、人形机器人及核心零部件研发生产销售",
  projectDescription: "云深处科技股份有限公司成立于2017年11月28日，注册资本37800万元人民币，注册地址为浙江省杭州市西湖区，是一家聚焦具身智能技术创新的四足仿生机器人研发商，专业从事四足机器人、人形机器人及核心零部件的研发、生产、销售和服务，国家级高新技术企业，被称为\"杭州六小龙\"之一。2025年7月完成近5亿元融资（含Pre-IPO轮，投资方含国家人工智能产业投资基金等），科创板IPO申请已获受理，拟募资25.03亿元。",
} as const;

const YUNSHENCHU_PROFILE_KEY_GROUPS: Array<{ field: string; keys: string[]; to: string | string[] }> = [
  {
    field: "成立时间",
    keys: ["investmanage_common.im_invest_subject_matter_a1.establish_date"],
    to: YUNSHENCHU_PROFILE_VALUES.establishDate,
  },
  {
    field: "注册资本（万元）",
    keys: ["investmanage_common.im_invest_subject_matter_a1.company_registered_capital"],
    to: YUNSHENCHU_PROFILE_VALUES.registeredCapital,
  },
  {
    field: "注册地",
    keys: ["investmanage_common.im_invest_subject_matter_a1.company_place"],
    to: [...YUNSHENCHU_PROFILE_VALUES.place],
  },
  {
    field: "项目所在地",
    keys: ["investmanage_common.im_sub_project_info_a1.project_location"],
    to: [...YUNSHENCHU_PROFILE_VALUES.place],
  },
  {
    field: "所属行业",
    keys: [
      "investmanage_common.im_invest_subject_matter_a1.company_industry",
      "investmanage_common.im_project_base_info_a1.industry_category",
      "investmanage_common.im_sub_project_info_a1.industry_category",
    ],
    to: [...YUNSHENCHU_PROFILE_VALUES.industry],
  },
  {
    field: "主营业务",
    keys: [
      "investmanage_common.im_project_base_info_a1.main_operations_or_products",
      "investmanage_common.im_sub_project_info_a1.main_product",
    ],
    to: YUNSHENCHU_PROFILE_VALUES.mainOperations,
  },
  {
    field: "项目简介",
    keys: ["investmanage_common.im_sub_project_info_a1.project_desc"],
    to: YUNSHENCHU_PROFILE_VALUES.projectDescription,
  },
];

function valueIsBlank(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  return Array.isArray(value) && value.length === 0;
}

function valuesEqual(left: unknown, right: string | string[]): boolean {
  if (Array.isArray(right)) return Array.isArray(left) && JSON.stringify(left) === JSON.stringify(right);
  return left === right;
}

function cloneProfileValue(value: string | string[]): string | string[] {
  return Array.isArray(value) ? [...value] : value;
}

/**
 * 为云深处构造「仅填空」的概况更新计划。
 * 任何目标绑定键已有不同的非空值均拒绝，避免意外覆盖人工维护的信息；已与目标一致的键不重复写入。
 */
export function createYunShenChuProfilePlan(
  projectNo: string,
  formJsonData: Record<string, unknown> | null | undefined,
  apply: boolean,
): ProfileUpdatePlan {
  if (!formJsonData || typeof formJsonData !== "object" || Array.isArray(formJsonData)) {
    throw new Error("详情表单未返回完整 formJsonData，拒绝写入");
  }

  const changes: ProfileFieldChange[] = [];
  for (const group of YUNSHENCHU_PROFILE_KEY_GROUPS) {
    const missing = group.keys.filter((key) => !(key in formJsonData));
    if (missing.length > 0) {
      throw new Error(`详情表单缺少“${group.field}”绑定字段 ${missing.join("、")}，拒绝写入`);
    }
    const conflicting = group.keys.filter((key) => !valueIsBlank(formJsonData[key]) && !valuesEqual(formJsonData[key], group.to));
    if (conflicting.length > 0) {
      const actual = conflicting.map((key) => `${key}=“${JSON.stringify(formJsonData[key])}”`).join("；");
      throw new Error(`“${group.field}”已有非空值且与计划不同：${actual}，拒绝覆盖`);
    }
    const keysToUpdate = group.keys.filter((key) => !valuesEqual(formJsonData[key], group.to));
    if (keysToUpdate.length > 0) {
      changes.push({
        field: group.field,
        keys: keysToUpdate,
        from: keysToUpdate.map((key) => formJsonData[key]),
        to: cloneProfileValue(group.to),
      });
    }
  }

  if (changes.length === 0) throw new Error("云深处概况字段已均为目标值，无需修改");
  return { mode: apply ? "apply" : "dry-run", projectNo, changes };
}

/** 将已校验计划应用到完整表单数据，并在写入前再次执行仅填空/目标一致校验。 */
export function buildYunShenChuProfileFormJson(
  formJsonData: Record<string, unknown> | null | undefined,
  plan: ProfileUpdatePlan,
): Record<string, unknown> {
  if (!formJsonData || typeof formJsonData !== "object" || Array.isArray(formJsonData)) {
    throw new Error("详情表单未返回完整 formJsonData，拒绝写入");
  }
  const formJson = { ...formJsonData };
  for (const change of plan.changes) {
    for (const key of change.keys) {
      if (!(key in formJson)) throw new Error(`写入前表单缺少“${change.field}”绑定字段 ${key}，拒绝写入`);
      if (!valueIsBlank(formJson[key]) && !valuesEqual(formJson[key], change.to)) {
        throw new Error(`写入前并发校验失败：“${change.field}”的 ${key} 已变为“${JSON.stringify(formJson[key])}”，拒绝覆盖`);
      }
      formJson[key] = cloneProfileValue(change.to);
    }
  }
  return formJson;
}

function printProfileUpdatePlan(plan: ProfileUpdatePlan): void {
  const lines = [
    `模式：${plan.mode}`,
    `项目编号：${plan.projectNo}`,
    "写入原则：完整表单原样回传；仅填充当前为空的已确认概况字段；已有不同非空值一律拒绝覆盖。",
  ];
  for (const change of plan.changes) {
    lines.push(`${change.field}：${JSON.stringify(change.from)} → ${JSON.stringify(change.to)}（${change.keys.length} 个绑定键）`);
  }
  lines.push(plan.mode === "dry-run"
    ? "结果：仅预览，未发送写请求。确认无误后加 --apply 执行写入。"
    : "结果：开始写入，写后将复读校验全部绑定键。");
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function assertYunShenChuProject(config: InvestConfig, projectNo: string): Promise<void> {
  const snapshot = createProjectRenameSnapshotFromDetail(await getSubProjectInfo(config, { projectNo }), projectNo);
  if (snapshot.projectName !== "云深处") {
    throw new Error(`项目名称校验失败：编号 ${projectNo} 当前为“${snapshot.projectName}”，不是“云深处”，拒绝套用云深处概况数据`);
  }
}

/** 写后复读：确认每个实际变更绑定键均等于计划目标值。 */
async function verifyYunShenChuProfileUpdate(config: InvestConfig, plan: ProfileUpdatePlan): Promise<void> {
  const verified = await fetchDirectProjectFormModel(config, { projectNo: plan.projectNo });
  const formJson = verified.formJsonData;
  const failures = plan.changes.flatMap((change) =>
    change.keys.filter((key) => !valuesEqual(formJson?.[key], change.to)).map((key) => `${key}=“${JSON.stringify(formJson?.[key])}”`),
  );
  if (failures.length > 0) {
    throw new Error(`写入响应成功但复读校验失败：${failures.join("；")}`);
  }
}

/** 补齐指定“云深处”项目已确认的概况空字段；默认 dry-run，--apply 才保存。 */
export async function runYunShenChuProfileUpdate(config: InvestConfig, options: { projectNo: string; apply?: boolean }): Promise<void> {
  const projectNo = options.projectNo.trim();
  if (!projectNo) throw new Error("--project-no 不能为空");

  await assertYunShenChuProject(config, projectNo);
  const model = await fetchDirectProjectFormModel(config, { projectNo });
  const plan = createYunShenChuProfilePlan(projectNo, model.formJsonData, options.apply === true);
  printProfileUpdatePlan(plan);
  if (!options.apply) return;

  await saveDirectProjectForm(config, { projectNo, formJson: buildYunShenChuProfileFormJson(model.formJsonData, plan) });
  await verifyYunShenChuProfileUpdate(config, plan);
  process.stdout.write(`结果：云深处概况补齐成功，已复读确认 ${plan.changes.length} 项字段的全部绑定键。\n`);
}

// ---------- 新增直投项目（model/create flowType=2，2026-08-28 生产抓包确认） ----------

/** 企业板块编码（抓包：天津九安医疗=深主板 "2"；语义按公开市场板块，不确定时由用户显式提供）。 */
export const COMPANY_SECTION_OPTIONS: Record<string, string> = {
  "1": "沪主板",
  "2": "深主板",
  "3": "北交所",
  "4": "港股",
  "5": "美股",
  "6": "新三板",
  "0": "非上市",
};

export function createProjectCreatePlan(options: {
  projectName: string;
  companyFullName: string;
  companyNo: string;
  companySection: string;
  establishDate: string;
  registeredCapital: string;
  place: string[];
  projectCharge: string;
  apply: boolean;
}): ProjectCreatePlan {
  const projectName = options.projectName.trim();
  const companyFullName = options.companyFullName.trim();
  if (!projectName) throw new Error("--project-name 不能为空（项目简称）");
  if (!companyFullName) throw new Error("--company-full-name 不能为空（被投企业全称）");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(options.establishDate)) {
    throw new Error(`--establish-date 日期格式应为 yyyy-MM-dd，收到：${options.establishDate}`);
  }
  const capitalRaw = String(options.registeredCapital).trim().replace(/,/g, "");
  if (!capitalRaw || !Number.isFinite(Number(capitalRaw))) {
    throw new Error(`--registered-capital 不是有效金额：${options.registeredCapital}`);
  }
  if (!/^\d{1,2}$/.test(options.companySection)) {
    throw new Error(`--company-section 应为企业板块数字编码（抓包样例 "2"=深主板），收到：${options.companySection}`);
  }
  if (options.place.length !== 3 || options.place.some((code) => !/^\d+$/.test(code))) {
    throw new Error(`--place 应为省/市/区三级编码（逗号分隔，如 12,1201,120104），收到：${options.place.join(",")}`);
  }
  const projectCharge = options.projectCharge.trim();
  if (!projectCharge) throw new Error("--project-charge 不能为空（项目负责人三元组）");
  const companyNo = options.companyNo.trim();
  if (!companyNo) throw new Error("--company-no 不能为空；必须来自已确认的企业主数据选择结果");
  return {
    mode: options.apply ? "apply" : "dry-run",
    projectName,
    companyFullName,
    companyNo,
    companySection: options.companySection,
    establishDate: options.establishDate,
    registeredCapital: normalizePlanAmount(capitalRaw),
    place: [...options.place],
    projectCharge,
  };
}

function normalizePlanAmount(value: string): string {
  return String(Number(value));
}

function printProjectCreatePlan(plan: ProjectCreatePlan): void {
  const lines = [
    `模式：${plan.mode}`,
    `新增项目简称：${plan.projectName}`,
    `被投企业：${plan.companyFullName}（来源：用户提供的已复核企业主数据）`,
    `企业编号：${plan.companyNo}（来源：企业选择器稳定标识；CLI 当前不提供自动企业查询）`,
    `企业板块：${plan.companySection}（${COMPANY_SECTION_OPTIONS[plan.companySection] ?? "未知"}；来源：用户输入，待企业接口权威返回）`,
    `成立时间：${plan.establishDate}，注册资本(万)：${plan.registeredCapital}（来源：用户输入，待企业接口权威返回）`,
    `注册地/项目所在地：${plan.place.join(" / ")}（来源：用户输入）`,
    `项目负责人：${plan.projectCharge}（来源：用户输入）`,
    "系统固定值：行业/来源为空数组，融资历史与附件不携带；项目编号由服务端生成。",
  ];
  if (plan.mode === "dry-run") {
    lines.push("结果：仅预览，未发送写请求。确认无误后加 --apply 执行写入。");
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

/** 按抓包契约组装 model/create 的 formJson（绑定键）与 originFormJson（原始 vModel 值）。 */
export function buildProjectCreatePayload(plan: ProjectCreatePlan): { formJson: Record<string, unknown>; originFormJson: Record<string, unknown> } {
  let chargeTuple: unknown;
  try {
    chargeTuple = JSON.parse(plan.projectCharge);
  } catch {
    throw new Error(`--project-charge 不是合法 JSON：${plan.projectCharge}（应为三元组数组）`);
  }
  if (!Array.isArray(chargeTuple)) {
    throw new Error(`--project-charge 应为 JSON 数组（如 ["T200000000","T2O...","operNo"]，三元组），收到：${plan.projectCharge}`);
  }
  const formJson: Record<string, unknown> = {
    "investmanage_common.im_invest_subject_matter_a1.company_no": plan.companyNo,
    "investmanage_common.im_invest_subject_matter_a1.company_name": plan.companyFullName,
    "investmanage_common.im_sub_project_info_a1.project_full_name": plan.companyFullName,
    "investmanage_common.im_project_base_info_a1.project_name": plan.projectName,
    "investmanage_common.im_sub_project_info_a1.sub_project_name": plan.projectName,
    "investmanage_common.im_invest_subject_matter_a1.company_section": plan.companySection,
    "investmanage_common.im_project_base_info_a1.industry_category": [],
    "investmanage_common.im_invest_subject_matter_a1.company_industry": [],
    "investmanage_common.im_sub_project_info_a1.industry_category": [],
    "investmanage_common.im_invest_subject_matter_a1.establish_date": plan.establishDate,
    "investmanage_common.im_invest_subject_matter_a1.company_registered_capital": plan.registeredCapital,
    "investmanage_common.im_project_base_info_a1.registered_address": [...plan.place],
    "investmanage_common.im_invest_subject_matter_a1.company_place": [...plan.place],
    "investmanage_common.im_sub_project_info_a1.project_location": [...plan.place],
    "investmanage_common.im_project_base_info_a1.project_source": [],
    "investmanage_common.im_project_base_info_a1.project_charge_no": [chargeTuple],
    "investmanage_common.im_project_base_info_a1.project_member": [chargeTuple],
  };
  // originFormJson 抓包里存的是原始 vModel 值（服务端审计用途）；对 CLI 构造场景以同名业务键回传。
  const originFormJson: Record<string, unknown> = {
    field1021775722686861: plan.projectName,
    field1041775722688378: plan.companySection,
    hzIndustryTreeSelect17755468742151775722689601: [],
    field1061775722691196: plan.establishDate,
    field1071775722692552: plan.registeredCapital,
    field1081775722693793: [...plan.place],
    ProjectSourceSelect: [],
    field1091775722698540: [chargeTuple],
    field1101775722699951: [chargeTuple],
    ProjectEquityFinancing: [],
  };
  return { formJson, originFormJson };
}

async function fetchAllProjects(
  config: InvestConfig,
  filters: { projectName?: string; companyName?: string } = {},
): Promise<Record<string, unknown>[]> {
  return fetchCompletePages({
    pageSize: 100,
    fetchPage: async (pageNo, pageSize) => {
      const data = await pageDirectImsProject(config, { pageNo, pageSize, ...filters });
      const nested = data.data && typeof data.data === "object" && !Array.isArray(data.data)
        ? data.data as Record<string, unknown>
        : undefined;
      const total = typeof data.total === "number"
        ? data.total
        : typeof nested?.total === "number" ? nested.total : null;
      return { records: extractProjectList(data), total };
    },
  });
}

/**
 * 新增直投项目储备（flowType=2）；高危——会真实创建项目并进入储备流程。
 * 默认 dry-run，--apply 才写入；写后 project list 复读确认新项目编号已生成。
 */
export async function runProjectCreate(config: InvestConfig, options: {
  projectName: string;
  companyFullName: string;
  companyNo: string;
  companySection: string;
  establishDate: string;
  registeredCapital: string;
  place: string;
  projectCharge: string;
  apply?: boolean;
}): Promise<void> {
  const place = options.place.split(",").map((code) => code.trim()).filter(Boolean);
  const plan = createProjectCreatePlan({ ...options, place, apply: options.apply === true });
  printProjectCreatePlan(plan);
  if (!options.apply) return;

  // 当前没有已验证的企业主数据查询/按 stable id 复读端点：预览可展示调用者已取得的字段，正式创建必须失败关闭。
  throw new Error("项目正式创建已失败关闭：企业主数据选择器的查询 URL、稳定标识复读和字段权威来源尚未形成脱敏契约 fixture。请先补齐前端抓包；不得把 project list 或自由文本当作企业主数据");
}

// ---------- 项目删除（deleteProjectInfoByIds，高危不可逆） ----------

/** 从项目列表记录中查找指定 projectNo，唯一命中才返回；否则拒绝。 */
async function findProjectByNo(
  config: InvestConfig,
  projectNo: string,
): Promise<Record<string, unknown>> {
  const records = await fetchAllProjects(config);
  const matches = records.filter((record) => firstString(record, PROJECT_NO_KEYS) === projectNo);
  if (matches.length === 0) {
    throw new Error(`项目列表中没有编号为 ${projectNo} 的项目，拒绝继续`);
  }
  if (matches.length > 1) {
    throw new Error(`项目编号 ${projectNo} 匹配到 ${matches.length} 条记录，数据异常，拒绝继续`);
  }
  const record = matches[0] as Record<string, unknown>;
  if (!record) throw new Error(`项目列表中没有编号为 ${projectNo} 的项目`);
  return record;
}

export function createProjectDeletePlan(
  record: Record<string, unknown>,
  projectNo: string,
  apply: boolean,
): ProjectDeletePlan {
  return {
    mode: apply ? "apply" : "dry-run",
    projectNo,
    projectName: firstString(record, PROJECT_LIST_NAME_KEYS) ?? "",
    companyName: firstString(record, COMPANY_NAME_KEYS) ?? "",
    projectProgress: firstString(record, ["projectProgress", "project_progress", "projectProgressName"]) ?? "",
  };
}

function printProjectDeletePlan(plan: ProjectDeletePlan): void {
  const lines = [
    `模式：${plan.mode}`,
    `目标项目：${plan.projectNo}（${plan.projectName || "（无名称）"}）`,
    `被投企业：${plan.companyName || "（空）"}，项目进度编码：${plan.projectProgress || "（空）"}`,
    "警告：项目删除不可逆；删除后复读列表确认该编号消失。",
  ];
  if (plan.mode === "dry-run") {
    lines.push("结果：仅预览，未发送写请求。确认无误后加 --apply 执行删除。");
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function verifyProjectDelete(config: InvestConfig, projectNo: string): Promise<void> {
  const records = await fetchAllProjects(config);
  if (records.some((record) => firstString(record, PROJECT_NO_KEYS) === projectNo)) {
    throw new Error(`写入响应成功但复读校验失败：项目 ${projectNo} 仍在列表中，请人工检查`);
  }
}

/**
 * 删除项目（高危不可逆）；默认 dry-run，--apply 才执行。
 * 删除前从项目列表确认编号存在且唯一；删除后复读确认编号消失。
 */
export async function runProjectDelete(config: InvestConfig, options: {
  projectNo: string;
  apply?: boolean;
}): Promise<void> {
  const projectNo = options.projectNo.trim();
  if (!projectNo) throw new Error("--project-no 不能为空");

  // 1) 删除前确认项目存在且唯一，展示其名称/企业供用户核对。
  const record = await findProjectByNo(config, projectNo);
  const plan = createProjectDeletePlan(record, projectNo, options.apply === true);
  printProjectDeletePlan(plan);
  if (!options.apply) return;

  // 2) 按 projectNos 数组删除（契约支持批量，CLI 每次只删一个以防误操作），
  // 3) 复读确认编号消失。
  await deleteProjectInfoByIds(config, [projectNo]);
  await verifyProjectDelete(config, projectNo);
  process.stdout.write(`结果：项目删除成功，已复读确认 ${projectNo} 已从项目列表移除。\n`);
}
