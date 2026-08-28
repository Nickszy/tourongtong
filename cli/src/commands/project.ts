import { createDirectProject, deleteProjectInfoByIds, extractProjectList, fetchDirectProjectFormModel, getSubProjectInfo, pageDirectImsProject, saveDirectProjectForm } from "../api/endpoints.js";
import { PROJECT_NAME_KEYS } from "../api/types.js";
import type { ProjectCreatePlan, ProjectDeletePlan, ProjectRenamePlan, ProjectRenameSnapshot, SubProjectInfoData } from "../api/types.js";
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

// ---------- 新增直投项目（model/create flowType=2，2026-08-28 生产抓包确认） ----------

/** 企业板块编码（语义按公开市场板块，不确定时由用户显式提供）。 */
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
  return {
    mode: options.apply ? "apply" : "dry-run",
    projectName,
    companyFullName,
    companyNo: options.companyNo.trim(),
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
    `被投企业：${plan.companyFullName}`,
    `企业编号：${plan.companyNo || "（自动生成）"}`,
    `企业板块：${plan.companySection}（${COMPANY_SECTION_OPTIONS[plan.companySection] ?? "未知"}）`,
    `成立时间：${plan.establishDate}，注册资本(万)：${plan.registeredCapital}`,
    `注册地/项目所在地：${plan.place.join(" / ")}`,
    `项目负责人：${plan.projectCharge}`,
    "其余字段：行业/来源按空数组提交，融资历史与附件不携带；项目编号由服务端生成。",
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
    throw new Error(`--project-charge 应为 JSON 数组（如 ["用户ID","组织ID","operNo"]，三元组），收到：${plan.projectCharge}`);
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

async function verifyProjectCreate(config: InvestConfig, projectName: string): Promise<string> {
  const data = await pageDirectImsProject(config, {
    pageNo: 1,
    pageSize: 20,
    projectName,
  });
  const records = extractProjectList(data);
  const matches = records.filter((record) => firstString(record, PROJECT_LIST_NAME_KEYS) === projectName);
  if (matches.length === 0) {
    throw new Error(`复读校验失败：项目列表中没有名称为“${projectName}”的新项目，请人工检查`);
  }
  const projectNo = firstString(matches[0] as Record<string, unknown>, PROJECT_NO_KEYS) ?? "";
  if (!projectNo) {
    throw new Error(`复读校验失败：新项目“${projectName}”缺少项目编号，请人工检查`);
  }
  return projectNo;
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

  const payload = buildProjectCreatePayload(plan);
  await createDirectProject(config, {
    flowType: "2",
    projectNo: "",
    formJson: payload.formJson,
    originFormJson: payload.originFormJson,
  });
  const projectNo = await verifyProjectCreate(config, plan.projectName);
  process.stdout.write(`结果：项目新增成功，已复读确认（新项目编号=${projectNo}）。\n`);
}

// ---------- 项目删除（deleteProjectInfoByIds，高危不可逆） ----------

/** 从项目列表记录中查找指定 projectNo，唯一命中才返回；否则拒绝。 */
async function findProjectByNo(
  config: InvestConfig,
  projectNo: string,
): Promise<Record<string, unknown>> {
  const data = await pageDirectImsProject(config, {
    pageNo: 1,
    pageSize: 50,
    projectName: "",
  });
  const records = extractProjectList(data);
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
  const data = await pageDirectImsProject(config, {
    pageNo: 1,
    pageSize: 50,
    projectName: "",
  });
  const records = extractProjectList(data);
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
