import { extractProjectList, fetchDirectProjectFormModel, getSubProjectInfo, pageDirectImsProject, saveDirectProjectForm } from "../api/endpoints.js";
import { PROJECT_NAME_KEYS } from "../api/types.js";
import type { ProjectRenamePlan, ProjectRenameSnapshot, SubProjectInfoData } from "../api/types.js";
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
