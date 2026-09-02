import { randomBytes } from "node:crypto";
import type { BizData, Envelope } from "./types.js";
import type { InvestConfig } from "../config.js";

export class ApiError extends Error {
  readonly httpStatus?: number;
  readonly respCode?: string | null;
  readonly respMsg?: string | null;
  readonly bizCode?: string | null;
  readonly bizMessage?: string | null;

  constructor(message: string, detail: { httpStatus?: number; respCode?: string | null; respMsg?: string | null; bizCode?: string | null; bizMessage?: string | null } = {}) {
    super(message);
    this.name = "ApiError";
    this.httpStatus = detail.httpStatus;
    this.respCode = detail.respCode;
    this.respMsg = detail.respMsg;
    this.bizCode = detail.bizCode;
    this.bizMessage = detail.bizMessage;
  }
}

const TIMEOUT_MS = 30_000;
/** 业务响应统一成功的内部标记（respCode="8000" + respMsg="成功"）。 */
export const BIZ_SUCCESS_RESP_CODE = "8000";

export function buildCookieHeader(config: InvestConfig): string {
  const parts: string[] = [];
  if (config.corpId) parts.push(`corpId=${config.corpId}`);
  if (config.operNo ?? config.operatorId) parts.push(`operNo=${config.operNo ?? config.operatorId}`);
  if (config.jsessionId) parts.push(`JSESSIONID=${config.jsessionId}`);
  if (config.token) parts.push(`token=${config.token}`);
  return parts.join("; ");
}

export function buildHeaders(config: InvestConfig): Record<string, string> {
  const headers: Record<string, string> = {
    "Accept": "application/json, text/plain, */*",
    "Content-Type": "application/json;charset=UTF-8",
    "Origin": config.baseUrl,
    "Referer": `${config.baseUrl}/investManage/web/`,
  };
  const cookie = buildCookieHeader(config);
  if (cookie) headers["Cookie"] = cookie;
  return headers;
}

export interface PostJsonOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** 覆盖默认请求头（网关登录接口不带业务 Cookie 时使用）。 */
  headersOverride?: Record<string, string>;
  /** 非 2xx 时仍尝试解析 JSON body 并返回（网关登录接口用 HTTP 500 承载业务错误）。 */
  parseJsonOnError?: boolean;
}

/** 对外屏蔽凭据：错误信息与日志永远不包含完整密钥。 */
export function redact(text: string, sensitiveValues: Array<string | undefined> = []): string {
  if (!text) return text;
  let masked = text;
  for (const value of sensitiveValues) {
    if (value) masked = masked.split(value).join("<redacted>");
  }
  return masked
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "<token>")
    .replace(/JSESSIONID(?:\s*[:=]\s*|\s+)[^;\s,}"']+/gi, "JSESSIONID=<redacted>")
    .replace(/token(?:\s*[:=]\s*|\s+)[^;\s,}"']+/gi, "token=<redacted>");
}

export async function postJson<T = BizData>(
  config: InvestConfig,
  path: string,
  body: Record<string, unknown>,
  options: PostJsonOptions = {},
): Promise<Envelope<T>> {
  const doFetch = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? TIMEOUT_MS);

  let response: Response;
  try {
    response = await doFetch(`${config.baseUrl}${path}`, {
      method: "POST",
      headers: options.headersOverride ?? buildHeaders(config),
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new ApiError(`请求超时（${options.timeoutMs ?? TIMEOUT_MS}ms）：POST ${path}`);
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new ApiError(`网络请求失败：POST ${path} ${redact(message, [config.token, config.jsessionId])}`, { httpStatus: 0 });
  } finally {
    clearTimeout(timer);
  }

  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ApiError(`读取响应失败：${redact(message, [config.token, config.jsessionId])}`, { httpStatus: response.status });
  }

  let parsed: Envelope<T> | null = null;
  try {
    parsed = JSON.parse(text) as Envelope<T>;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    // 网关登录接口以 HTTP 500 + JSON body 承载业务错误（如短信频控），允许调用方自行解读。
    if (options.parseJsonOnError && parsed) {
      return parsed as Envelope<T>;
    }
    throw new ApiError(`HTTP ${response.status} ${response.statusText}：POST ${path} ${redact(text.slice(0, 500), [config.token, config.jsessionId])}`, {
      httpStatus: response.status,
    });
  }

  if (!parsed) {
    throw new ApiError(`响应不是合法 JSON：POST ${path} ${redact(text.slice(0, 200), [config.token, config.jsessionId])}`, {
      httpStatus: response.status,
    });
  }

  if (parsed.code !== undefined && parsed.code !== 200) {
    const message = redact(String(parsed.msg ?? ""), [config.token, config.jsessionId]);
    throw new ApiError(`顶层 code=${parsed.code} ${message}`.trim(), { httpStatus: response.status });
  }

  return parsed;
}

/** 统一业务成功判断：data.success === true，业务 code 兼容 "000000" / "200"（缺失时放宽）。
 * 注意：respCode 为交易码（如 "IMPV0002"）且 respMsg 非空时，respMsg 是业务错误信息，
 * 即使 success=true 也视为失败——生产接口存在此类「伪成功」响应。 */
export function assertBizSuccess(
  data: BizData | null | undefined,
  sensitiveValues: Array<string | undefined> = [],
): void {
  if (!data || typeof data !== "object") {
    throw new ApiError("响应缺少 data 业务数据");
  }
  const okCodes = new Set(["000000", "200"]);
  const codeOk = data.code === undefined || data.code === null || okCodes.has(String(data.code));
  // respCode 是交易码回显（非 8000/成功码）且带 respMsg → 业务拒绝（如 IMPV0002 "该估值日期已存在该估值方法！"）
  const respCodeEcho = data.respCode !== undefined && data.respCode !== null && String(data.respCode) !== "8000" && String(data.respMsg ?? "").trim() !== "";
  if (!data.success || !codeOk || respCodeEcho) {
    // 拼接两者保留最具体信息；respMsg（业务拒绝详情）优先展示，message 兜底。
    const primary = String(data.respMsg || data.message || "未知原因");
    const secondary = data.respMsg && data.message && data.respMsg !== data.message ? `（${String(data.message)}）` : "";
    const bizMessage = redact(`${primary}${secondary}`, sensitiveValues);
    throw new ApiError(
      `业务失败：${bizMessage}`.trim(),
      {
        respCode: data.respCode ?? null,
        respMsg: data.respMsg ? redact(String(data.respMsg), sensitiveValues) : null,
        bizCode: data.code ?? null,
        bizMessage: data.message ? redact(String(data.message), sensitiveValues) : null,
      },
    );
  }
}

/** 兼容多种分页列表字段名，安全提取数组。 */
export function extractList(data: BizData, candidates: string[]): Record<string, unknown>[] {
  for (const key of candidates) {
    const value = data[key];
    if (Array.isArray(value)) {
      return value as Record<string, unknown>[];
    }
  }
  return [];
}

export interface CompletePageOptions<T> {
  pageSize?: number;
  /** 防御上限只用于阻止失控接口；触发时必须报错，绝不返回截断结果。 */
  maxPages?: number;
  fetchPage: (pageNo: number, pageSize: number) => Promise<{ records: T[]; total?: number | null }>;
}

/**
 * 按接口 total/终止条件完整翻页。任何 total 漂移、空页早停或防御上限都会报错，
 * 避免用不完整列表做唯一性、删除、差值或复读校验。
 */
export async function fetchCompletePages<T>(options: CompletePageOptions<T>): Promise<T[]> {
  const pageSize = options.pageSize ?? 100;
  const maxPages = options.maxPages ?? 10_000;
  if (!Number.isInteger(pageSize) || pageSize <= 0) throw new Error(`pageSize 应为正整数，收到：${pageSize}`);
  if (!Number.isInteger(maxPages) || maxPages <= 0) throw new Error(`maxPages 应为正整数，收到：${maxPages}`);

  const all: T[] = [];
  let expectedTotal: number | undefined;
  for (let pageNo = 1; pageNo <= maxPages; pageNo += 1) {
    const page = await options.fetchPage(pageNo, pageSize);
    if (typeof page.total === "number") {
      if (!Number.isInteger(page.total) || page.total < 0) throw new Error(`分页接口返回非法 total=${page.total}`);
      if (expectedTotal === undefined) expectedTotal = page.total;
    }
    all.push(...page.records);

    if (expectedTotal !== undefined) {
      if (all.length >= expectedTotal) {
        if (all.length !== expectedTotal) throw new Error(`分页返回 ${all.length} 条但 total=${expectedTotal}，数据重复或契约异常`);
        return all;
      }
      if (page.records.length === 0) throw new Error(`分页在第 ${pageNo} 页提前返回空页，仅取得 ${all.length}/${expectedTotal} 条`);
    } else if (page.records.length < pageSize) {
      return all;
    }
  }
  throw new Error(`完整分页达到防御上限 ${maxPages} 页仍未结束，拒绝返回截断列表`);
}

// ---------- multipart/form-data（现金流写入接口契约，2026-08-28 生产抓包确认） ----------

export interface MultipartPart {
  name: string;
  value: string;
}

/** 生成随机 boundary（与浏览器 WebKitFormBoundary 同构，服务端按 boundary 解析）。 */
export function buildMultipartBoundary(): string {
  return `----InvestCliFormBoundary${randomBytes(12).toString("hex")}`;
}

/** 按浏览器契约序列化 multipart body：每个 part 用 \r\n 分隔，Content-Disposition 仅含 name。 */
export function buildMultipartBody(parts: MultipartPart[], boundary: string): string {
  const segments = parts.map((part) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"\r\n\r\n${part.value}\r\n`,
  );
  return `${segments.join("")}--${boundary}--\r\n`;
}

/**
 * multipart 写请求：与 postJson 同样的鉴权头 + envelope/伪成功校验。
 * 现金流 addInvestorCashFlow/editInvestorCashFlow 走此通道（URL query 带 headers 提示，服务端契约要求）。
 */
export async function postMultipart<T = BizData>(
  config: InvestConfig,
  path: string,
  query: string,
  parts: MultipartPart[],
  options: PostJsonOptions = {},
): Promise<Envelope<T>> {
  const boundary = buildMultipartBoundary();
  const body = buildMultipartBody(parts, boundary);
  const headers = {
    ...buildHeaders(config),
    "Content-Type": `multipart/form-data; boundary=${boundary}`,
  };
  const doFetch = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? TIMEOUT_MS);

  let response: Response;
  try {
    response = await doFetch(`${config.baseUrl}${path}?${query}`, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new ApiError(`请求超时（${options.timeoutMs ?? TIMEOUT_MS}ms）：POST ${path}`);
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new ApiError(`网络请求失败：POST ${path} ${redact(message, [config.token, config.jsessionId])}`, { httpStatus: 0 });
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text();
  let parsed: Envelope<T> | null = null;
  try {
    parsed = JSON.parse(text) as Envelope<T>;
  } catch {
    parsed = null;
  }
  if (!response.ok || !parsed) {
    throw new ApiError(`HTTP ${response.status} ${response.statusText}：POST ${path} ${redact(text.slice(0, 500), [config.token, config.jsessionId])}`, {
      httpStatus: response.status,
    });
  }
  if (parsed.code !== undefined && parsed.code !== 200) {
    const message = redact(String(parsed.msg ?? ""), [config.token, config.jsessionId]);
    throw new ApiError(`顶层 code=${parsed.code} ${message}`.trim(), { httpStatus: response.status });
  }
  return parsed;
}
