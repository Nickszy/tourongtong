import { assertBizSuccess, postJson } from "./client.js";
import { extractList } from "./client.js";
import type { BpmFormData, BizData, CashFlowDetail, CashFlowQuery, DirectProjectFormModelData, DirectProjectFormModelQuery, Envelope, FormFieldConfig, FormJsonData, FormModelQuery, PageProjectQuery, ParsedFormModel, SaveDirectProjectFormQuery, SubProjectInfoData, SubProjectInfoQuery, ValuationQuery, ValuationRecord } from "./types.js";
import type { InvestConfig } from "../config.js";
import type { PostJsonOptions } from "./client.js";

// ---------- 登录（网关 mcmc，匿名接口，无需 token） ----------

/**
 * 网关登录接口（/gate/mcss/mcmc/*）的响应是扁平业务结构（{code, msg, token?...}），
 * 没有外层 envelope.data 包装；HTTP 500 也承载业务错误。直接返回解析后的 body。
 */
async function postGateRaw(config: InvestConfig, path: string, body: Record<string, unknown>, options?: PostJsonOptions): Promise<BizData> {
  const gateConfig: InvestConfig = { ...config, token: "", jsessionId: undefined };
  const headers = buildGateHeaders(gateConfig);
  const envelope = await postJson<BizData>(gateConfig, path, body, { ...options, headersOverride: headers, parseJsonOnError: true });
  return (envelope.data ?? (envelope as unknown as BizData)) as BizData;
}

function buildGateHeaders(config: InvestConfig): Record<string, string> {
  // 网关要求带会话 Cookie（corpId/operNo/opInfoKey）才会真正处理；
  // 缺失时返回 sysRspHead 空成功结构，实际未执行任何操作。
  const cookieParts: string[] = [];
  if (config.corpId) cookieParts.push(`corpId=${config.corpId}`);
  cookieParts.push(`operNo=${config.operNo ?? config.operatorId}`);
  cookieParts.push(`opInfoKey=MCMC_LOGIN${config.operNo ?? config.operatorId}`);
  return {
    "Accept": "application/json, text/plain, */*",
    "Content-Type": "application/json;charset=UTF-8",
    "Origin": config.baseUrl,
    "Referer": `${config.baseUrl}/gate/web/`,
    "Cookie": cookieParts.join("; "),
  };
}

/** 网关响应成功判定：code 为 200/000000 或 success===true；其余取 msg/selfMsg 报错。 */
function assertGateSuccess(data: BizData | null | undefined, action: string): BizData {
  if (!data) throw new Error(`${action}：响应缺少数据`);
  // 网关两种成功包装：{code:"200"} 或 {sysRspHead:{code:"00000000000"}}；失败为 {code:500,msg/selfMsg}。
  const sysHead = data.sysRspHead as { code?: string; message?: string } | undefined;
  if (sysHead && typeof sysHead === "object") {
    if (sysHead.code === "00000000000") return data;
    throw new Error(`${action}失败：${sysHead.message ?? "未知原因"}（sysCode=${sysHead.code}）`);
  }
  const code = data.code === undefined || data.code === null ? null : String(data.code);
  const ok = code === null ? data.success === true : code === "200" || code === "000000" || data.success === true;
  if (!ok) {
    const reason = String(data.selfMsg ?? data.message ?? data.msg ?? "未知原因");
    throw new Error(`${action}失败：${reason}${code ? `（code=${code}）` : ""}`);
  }
  return data;
}

/** 发送短信验证码（loginType=01 手机验证码登录）。 */
export async function sendLoginMsgCode(config: InvestConfig, phone: string, options?: PostJsonOptions): Promise<BizData> {
  const data = await postGateRaw(config, "/gate/mcss/mcmc/getMsgCode", { phone }, options);
  return assertGateSuccess(data, "验证码发送");
}

export interface LoginResult {
  token: string;
  operNo: string;
  alias?: string;
  userRole?: string;
  opInfoKey?: string;
  raw: BizData;
}

/** 递归在响应对象中寻找 JWT 形态（三段式）的 token 值；返回第一个命中。 */
function findJwtToken(value: unknown, depth = 0): string | undefined {
  if (depth > 6) return undefined;
  if (typeof value === "string") {
    return value.split(".").length === 3 && value.length > 40 && /^eyJ/.test(value) ? value : undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findJwtToken(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      // 跳过错误消息字段，避免误提取
      if (/msg|message/i.test(key)) continue;
      const found = findJwtToken(item, depth + 1);
      if (found) return found;
    }
  }
  return undefined;
}

/** 从登录响应中提取新 token；递归兼容 token 在顶层 / data / bodyBusi / userInfo 等任意嵌套。 */
export function extractLoginToken(data: BizData): LoginResult {
  const token = findJwtToken(data);
  if (!token) {
    throw new Error("登录响应中未找到 token（响应结构不符合预期），拒绝保存");
  }
  const operNoRaw = data.operNo ?? (data.data as BizData | undefined)?.operNo ?? (data.userInfo as BizData | undefined)?.operNo;
  return {
    token,
    operNo: typeof operNoRaw === "string" ? operNoRaw : "",
    alias: typeof data.alias === "string" ? data.alias : undefined,
    userRole: data.userRole === undefined ? undefined : String(data.userRole),
    opInfoKey: typeof data.opInfoKey === "string" ? data.opInfoKey : undefined,
    raw: data,
  };
}

/** 验证码登录（loginType=01），成功返回新 token。 */
export async function loginWithMsgCode(config: InvestConfig, phone: string, msgCode: string, options?: PostJsonOptions): Promise<LoginResult> {
  const data = assertGateSuccess(await postGateRaw(config, "/gate/mcss/mcmc/login", { phone, msgCode, loginType: "01" }, options), "登录");
  return extractLoginToken(data);
}

// ---------- 项目池 ----------

export async function pageDirectImsProject(config: InvestConfig, query: PageProjectQuery, options?: PostJsonOptions) {
  const envelope = await postJson<BizData>(config, "/investManage/project/pageDirectImsProject", {
    pageNo: query.pageNo,
    pageSize: query.pageSize,
    projectName: query.projectName ?? "",
    companyName: query.companyName ?? "",
    projectFlow: query.projectFlow ?? "",
    projectProgress: query.projectProgress ?? "",
    projectMember: query.projectMember ?? "",
    operatorId: config.operatorId,
    token: config.token,
  }, options);
  assertBizSuccess(envelope.data, [config.token, config.jsessionId]);
  return envelope.data as BizData;
}

/** 项目列表实际位于 data.dataList；同时保留旧候选字段兼容。 */
export function extractProjectList(data: BizData): Record<string, unknown>[] {
  const nested = data.data;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const dataList = (nested as Record<string, unknown>).dataList;
    if (Array.isArray(dataList)) return dataList as Record<string, unknown>[];
  }
  return extractList(data, ["dataList", "list", "records", "rows", "data", "result", "imsProjectList", "projectList"]);
}

// ---------- 子项目详情 ----------

/** 网页端 module 6162 的 getSubProjectInfo：按 projectNo 精确读取。 */
export async function getSubProjectInfo(
  config: InvestConfig,
  query: SubProjectInfoQuery,
  options?: PostJsonOptions,
): Promise<SubProjectInfoData> {
  const envelope = await postJson<SubProjectInfoData>(
    config,
    "/investManage/investManager/getSubProjectInfo",
    {
      projectNo: query.projectNo,
      operatorId: config.operatorId,
      token: config.token,
    },
    options,
  );
  assertBizSuccess(envelope.data, [config.token, config.jsessionId]);
  return envelope.data as SubProjectInfoData;
}

// ---------- 直投项目详情表单（网页端 direct-project-detail） ----------

/**
 * 读取直投项目详情的完整编辑表单与 formJsonData。
 * 与网页端 direct-project-detail 组件参数保持一致；formJsonData 是 saveData 的无损回传基线。
 */
export async function fetchDirectProjectFormModel(
  config: InvestConfig,
  query: DirectProjectFormModelQuery,
  options?: PostJsonOptions,
): Promise<DirectProjectFormModelData> {
  const envelope = await postJson<DirectProjectFormModelData>(
    config,
    "/investManage/online/form/workflow/model/form",
    {
      stepFlag: "direct-project-detail",
      flowType: "11",
      projectNo: query.projectNo,
      flowNode: query.projectNo,
      operatorId: config.operatorId,
      token: config.token,
    },
    options,
  );
  assertBizSuccess(envelope.data, [config.token, config.jsessionId]);
  return envelope.data as DirectProjectFormModelData;
}

/**
 * 保存直投项目详情表单。
 * 调用方必须将 fetchDirectProjectFormModel 返回的完整 formJsonData 原样回传，
 * 仅修改经校验允许变更的键，避免覆盖附件、成员、行业等数据。
 */
export async function saveDirectProjectForm(
  config: InvestConfig,
  query: SaveDirectProjectFormQuery,
  options?: PostJsonOptions,
): Promise<BizData> {
  const envelope = await postJson<BizData>(
    config,
    "/investManage/online/form/workflow/model/saveData",
    {
      stepFlag: "direct-project-detail",
      flowType: "11",
      projectNo: query.projectNo,
      flowNode: query.projectNo,
      formJson: query.formJson,
      operatorId: config.operatorId,
      token: config.token,
    },
    options,
  );
  assertBizSuccess(envelope.data, [config.token, config.jsessionId]);
  return envelope.data as BizData;
}

// ---------- 表单模型 ----------

export async function fetchFormModel(config: InvestConfig, query: FormModelQuery, options?: PostJsonOptions) {
  const envelope = await postJson<BizData>(config, "/investManage/online/form/workflow/model/form", {
    stepFlag: query.stepFlag ?? "",
    flowType: query.flowType,
    flowNode: query.flowNode ?? "",
    operatorId: config.operatorId,
    token: config.token,
  }, options);
  assertBizSuccess(envelope.data, [config.token, config.jsessionId]);
  return envelope.data as BizData & { bpmFormData?: BpmFormData | null };
}

export function parseFormModel(data: BizData & { bpmFormData?: BpmFormData | null }): ParsedFormModel {
  const bpm = data.bpmFormData ?? {};
  const result: ParsedFormModel = {
    formId: bpm.id,
    formName: bpm.name,
    conf: undefined,
    confParseError: undefined,
    fields: [],
    fieldParseErrors: [],
  };

  if (typeof bpm.conf === "string" && bpm.conf) {
    try {
      result.conf = JSON.parse(bpm.conf) as unknown;
    } catch (error) {
      result.conf = bpm.conf;
      result.confParseError = error instanceof Error ? error.message : String(error);
    }
  }

  if (Array.isArray(bpm.fields)) {
    bpm.fields.forEach((raw, index) => {
      if (typeof raw !== "string") {
        result.fields.push(raw as FormFieldConfig);
        return;
      }
      try {
        result.fields.push(JSON.parse(raw) as FormFieldConfig);
      } catch (error) {
        result.fieldParseErrors.push({ index, error: error instanceof Error ? error.message : String(error) });
      }
    });
  }

  return result;
}

// ---------- 现金流 ----------

export async function pageInvestorCashFlow(config: InvestConfig, query: CashFlowQuery, options?: PostJsonOptions) {
  const envelope = await postJson<BizData>(config, "/investManage/investManagerCashFlow/pageInvestorCashFlow", {
    counterCashFlowType: query.counterCashFlowType,
    dealDate: query.dealDate ?? "",
    counterPartyType: query.counterPartyType ?? null,
    counterPartyId: query.counterPartyId,
    pageSize: query.pageSize,
    pageNo: query.pageNo,
    accountType: query.accountType ?? "",
    dealStartDate: query.dealStartDate,
    dealEndDate: query.dealEndDate,
    modelFlag: query.modelFlag,
    operatorId: config.operatorId,
    token: config.token,
  }, options);
  assertBizSuccess(envelope.data, [config.token, config.jsessionId]);
  return envelope.data as BizData & { imsCashFlowDetailsList?: CashFlowDetail[] | null };
}

export function extractCashFlowList(data: BizData & { imsCashFlowDetailsList?: CashFlowDetail[] | null }): CashFlowDetail[] {
  return Array.isArray(data.imsCashFlowDetailsList) ? data.imsCashFlowDetailsList : [];
}

// ---------- 估值 ----------

export async function listValuations(config: InvestConfig, query: ValuationQuery, options?: PostJsonOptions) {
  const envelope = await postJson<BizData>(config, "/investManage/IMPV0001", {
    transCode: "IMPV0001",
    pageNo: query.pageNo,
    pageSize: query.pageSize,
    projectNo: query.projectNo,
    operatorId: config.operatorId,
    token: config.token,
  }, options);
  assertBizSuccess(envelope.data, [config.token, config.jsessionId]);
  return envelope.data as BizData & { data?: ValuationRecord[] | null };
}

export function extractValuationList(data: BizData & { data?: ValuationRecord[] | null }): ValuationRecord[] {
  return Array.isArray(data.data) ? data.data : [];
}

/**
 * 保存估值记录（IMPV0002）。
 * ⚠️ 接口语义为「按 projectNo + valuedDate 覆盖式录入（upsert，待实证）」：
 * 服务端参数不含 id/projectValuationNo，无法按主键精确定位。
 * 调用方（valuation update 命令）必须：写入前读取该日期当前完整记录做并发校验，
 * 写入后复读该项目的全部估值记录，确认没有出现同日期重复记录且目标字段已更新。
 */
/**
 * 保存估值记录（IMPV0002）。生产前端契约（2026-08-28 抓包确认）：
 * - **无 id = 新增**；**带 id = 按 id 更新**（upsert）。
 * - 同日期同方法新增会被服务端拒绝（respMsg「该估值日期已存在该估值方法！」）。
 * - IMPV0003 = 按 id 删除（body 仅 {transCode, id}），CLI 暂未封装。
 * - 更新 body 需带全字段：valuedDate/remark/projectNo/valuationMethod/currency/fundingRound/
 *   companyValuation/shareHoldingRatio/projectValuation/liquidityDiscount/majorShareholder/
 *   isLeadInstructor/coInvestorName/isValuationAdjustmentTriggered/preValuation/realizedProfit/netBookValue。
 */
export async function saveValuation(config: InvestConfig, body: {
  id?: number | null;
  valuedDate: string;
  projectNo: string;
  valuationMethod: string;
  currency: string;
  fundingRound: string;
  companyValuation: string;
  shareHoldingRatio: string;
  projectValuation: string;
  liquidityDiscount: number;
  majorShareholder?: string;
  isLeadInstructor: number;
  coInvestorName?: string;
  isValuationAdjustmentTriggered?: number | string | null;
  preValuation: string;
  realizedProfit?: string;
  netBookValue?: string;
  remark: string;
}, options?: PostJsonOptions): Promise<BizData> {
  const envelope = await postJson<BizData>(config, "/investManage/IMPV0002", {
    transCode: "IMPV0002",
    ...body,
    operatorId: config.operatorId,
    token: config.token,
  }, options);
  assertBizSuccess(envelope.data, [config.token, config.jsessionId]);
  // 保存写响应快照（已 gitignore），用于事后核对接口真实返回。
  try {
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const { join, dirname } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const snapshotDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "snapshots");
    mkdirSync(snapshotDir, { recursive: true });
    const stamp = body.projectNo;
    writeFileSync(
      join(snapshotDir, `IMPV0002-response-${stamp}.json`),
      JSON.stringify(envelope, null, 2),
      { mode: 0o600 },
    );
  } catch {
    // 快照失败不影响主流程
  }
  return envelope.data as BizData;
}
