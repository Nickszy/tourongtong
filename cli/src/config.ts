export interface InvestConfig {
  baseUrl: string;
  operatorId: string;
  token: string;
  corpId?: string;
  operNo?: string;
  jsessionId?: string;
}

export class MissingConfigError extends Error {
  readonly missing: string[];

  constructor(missing: string[]) {
    super(`缺少必要的认证配置：${missing.join(", ")}。请通过环境变量提供（如 INVEST_TOKEN）。`);
    this.name = "MissingConfigError";
    this.missing = missing;
  }
}

export const DEFAULT_BASE_URL = "https://ims.hzbank.com.cn:9110";

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ENV_LOCAL_KEYS = ["INVEST_BASE_URL", "INVEST_OPERATOR_ID", "INVEST_TOKEN", "INVEST_CORP_ID", "INVEST_OPER_NO", "INVEST_JSESSIONID"] as const;

export type EnvLocalKey = typeof ENV_LOCAL_KEYS[number];
export type CredentialSource = "cli/.env.local" | "环境变量" | "环境变量 + cli/.env.local" | "无";

export interface ResolvedInvestConfig {
  config: InvestConfig;
  sourceByKey: Partial<Record<EnvLocalKey, "environment" | "cli/.env.local">>;
}

/** .env.local 位置固定在 cli/ 目录（与 package.json 同级），已被 .gitignore 排除。 */
export function envLocalPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "..", ".env.local");
}

/**
 * 读取 cli/.env.local 的 KEY=VALUE（已 gitignore，不提交）。
 * 环境变量始终优先：同名时 env 覆盖文件值。
 */
export function readEnvLocal(env: Record<string, string | undefined> = process.env): Record<string, string> {
  const result: Record<string, string> = {};
  // 测试或特殊场景可设 INVEST_NO_ENV_LOCAL=1 完全禁用文件读取。
  if (env["INVEST_NO_ENV_LOCAL"] === "1") return mergedFromEnv(env, result);
  try {
    const text = readFileSync(envLocalPath(), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!(ENV_LOCAL_KEYS as readonly string[]).includes(key)) continue;
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (value) result[key] = value;
    }
  } catch {
    // 文件不存在或不可读时静默忽略——env 仍可用。
  }
  return mergedFromEnv(env, result);
}

/** env 覆盖合并：仅当 env 未设置时采用文件值。 */
function mergedFromEnv(env: Record<string, string | undefined>, fromFile: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = { ...fromFile };
  for (const key of ENV_LOCAL_KEYS) {
    const fromEnv = env[key];
    if (fromEnv && fromEnv.trim()) merged[key] = fromEnv;
  }
  return merged;
}

function readEnv(env: Record<string, string | undefined>): InvestConfig {
  return resolveConfig(env).config;
}

/** 解析配置及每个字段的实际来源；只返回来源标签，不返回任何额外密钥内容。 */
export function resolveConfig(env: Record<string, string | undefined> = process.env): ResolvedInvestConfig {
  const merged = readEnvLocal(env);
  const sourceByKey: ResolvedInvestConfig["sourceByKey"] = {};
  for (const key of ENV_LOCAL_KEYS) {
    if (env[key]?.trim()) sourceByKey[key] = "environment";
    else if (merged[key]?.trim()) sourceByKey[key] = "cli/.env.local";
  }
  const baseUrl = merged["INVEST_BASE_URL"]?.trim() || DEFAULT_BASE_URL;
  const operatorId = merged["INVEST_OPERATOR_ID"]?.trim() || "";
  const token = merged["INVEST_TOKEN"]?.trim() || "";
  const corpId = merged["INVEST_CORP_ID"]?.trim() || undefined;
  const operNo = merged["INVEST_OPER_NO"]?.trim() || undefined;
  const jsessionId = merged["INVEST_JSESSIONID"]?.trim() || undefined;
  return {
    config: { baseUrl: baseUrl.replace(/\/+$/, ""), operatorId, token, corpId, operNo, jsessionId },
    sourceByKey,
  };
}

export function describeCredentialSource(resolved: ResolvedInvestConfig): CredentialSource {
  const sources = new Set([
    resolved.sourceByKey.INVEST_OPERATOR_ID,
    resolved.sourceByKey.INVEST_TOKEN,
  ].filter(Boolean));
  if (sources.size === 0) return "无";
  if (sources.size === 1) return sources.has("environment") ? "环境变量" : "cli/.env.local";
  return "环境变量 + cli/.env.local";
}

/**
 * 读取认证配置。认证字段缺失时抛出 MissingConfigError，
 * 调用方在真正发请求前才触发此函数，保证 --help/单元测试可无认证运行。
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): InvestConfig {
  const config = readEnv(env);
  const missing: string[] = [];
  if (!config.operatorId) missing.push("INVEST_OPERATOR_ID");
  if (!config.token) missing.push("INVEST_TOKEN");
  if (missing.length > 0) throw new MissingConfigError(missing);
  return config;
}

/** 仅供展示用途（如 config check），不抛错。 */
export function peekConfig(env: Record<string, string | undefined> = process.env): InvestConfig {
  return readEnv(env);
}
