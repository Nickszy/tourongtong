import { writeFileSync, readFileSync, existsSync, rmSync, chmodSync } from "node:fs";
import { sendLoginMsgCode, loginWithMsgCode } from "../api/endpoints.js";
import type { LoginResult } from "../api/endpoints.js";
import type { CredentialSource, InvestConfig } from "../config.js";
import { describeCredentialSource, envLocalPath, peekConfig, resolveConfig } from "../config.js";

/** CLI 顶层 code !== 200 视为失败（网关响应无业务 success 字段时兜底）。 */

export async function runLoginSend(config: InvestConfig, options: { phone: string }): Promise<void> {
  const phone = options.phone.trim();
  if (!/^1\d{10}$/.test(phone)) {
    throw new Error(`--phone 应为 11 位手机号，收到：${phone}`);
  }
  await sendLoginMsgCode(config, phone);
  process.stdout.write(`验证码已发送至 ${phone.slice(0, 3)}****${phone.slice(7)}，请查收短信。\n`);
  process.stdout.write(`收到后执行：npm --prefix cli run cli -- login verify --phone ${phone} --msg-code <验证码>\n`);
}

/** 把凭据写入 cli/.env.local（已 gitignore）。重复字段整行替换，未知行保留。 */
export function saveCredentialsToEnvLocal(result: LoginResult, path = envLocalPath()): void {
  const updates = new Map<string, string>([
    ["INVEST_OPERATOR_ID", result.operNo],
    ["INVEST_OPER_NO", result.operNo],
    ["INVEST_TOKEN", result.token],
  ]);
  const removeKeys = new Set(["INVEST_JSESSIONID"]);

  let lines: string[] = [];
  if (existsSync(path)) {
    lines = readFileSync(path, "utf8").split(/\r?\n/);
  }
  const seen = new Set<string>();
  lines = lines.map((line) => {
    const eq = line.indexOf("=");
    if (eq <= 0) return line;
    const key = line.slice(0, eq).trim();
    if (removeKeys.has(key)) return "";
    if (!updates.has(key)) return line;
    seen.add(key);
    return `${key}=${updates.get(key)}`;
  });
  for (const [key, value] of updates) {
    if (!seen.has(key)) lines.push(`${key}=${value}`);
  }
  writeFileSync(path, `${lines.join("\n")}\n`, { mode: 0o600 });
  // mode 仅在新建时生效；已有文件必须显式收紧权限。
  chmodSync(path, 0o600);
}

export async function runLoginVerify(config: InvestConfig, options: { phone: string; msgCode: string }): Promise<void> {
  const phone = options.phone.trim();
  const msgCode = options.msgCode.trim();
  if (!/^1\d{10}$/.test(phone)) {
    throw new Error(`--phone 应为 11 位手机号，收到：${phone}`);
  }
  if (!/^\d{4,8}$/.test(msgCode)) {
    throw new Error(`--msg-code 应为 4-8 位数字验证码`);
  }
  const result = await loginWithMsgCode(config, phone, msgCode);
  // operNo 是登录结果（响应 bodyBusi 返回），不是登录输入；缺失说明响应结构异常，拒绝保存。
  if (!result.operNo) {
    throw new Error("登录成功但响应缺少 operNo（操作员 ID），已拒绝保存凭据");
  }
  saveCredentialsToEnvLocal(result);
  process.stdout.write(`登录成功，凭据已安全保存到 ${envLocalPath()}（已 gitignore，权限 0600）。\n`);
  process.stdout.write(`  operNo: ${result.operNo}\n`);
  process.stdout.write("  token:  <已安全保存，不显示任何片段>\n");
  process.stdout.write(`后续命令无需再传 INVEST_TOKEN/INVEST_OPERATOR_ID 环境变量；token 过期后请重新 login send → verify。\n`);
}

export interface LoginStatus {
  authenticated: boolean;
  credentialSource: CredentialSource;
  baseUrl: string;
  operatorIdPresent: boolean;
  tokenPresent: boolean;
  corpIdPresent: boolean;
}

/** 返回不含任何密钥内容的机器可读登录状态。 */
export function getLoginStatus(env: Record<string, string | undefined> = process.env): LoginStatus {
  const resolved = resolveConfig(env);
  const config = resolved.config;
  return {
    authenticated: Boolean(config.operatorId && config.token),
    credentialSource: describeCredentialSource(resolved),
    baseUrl: config.baseUrl,
    operatorIdPresent: Boolean(config.operatorId),
    tokenPresent: Boolean(config.token),
    corpIdPresent: Boolean(config.corpId),
  };
}

export function runLoginStatus(options: { output?: "text" | "json" } = {}): void {
  const status = getLoginStatus();
  if (options.output === "json") {
    process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
    return;
  }
  const path = envLocalPath();
  const config = peekConfig();
  const masked = (value?: string) => (value ? `<已设置，长度 ${value.length}>` : "未设置");
  const lines = [
    `登录状态：${status.authenticated ? "已登录" : "未登录"}`,
    `凭据来源：${status.credentialSource}（${path}）`,
    `baseUrl:    ${config.baseUrl}`,
    `operatorId: ${config.operatorId || "未设置"}`,
    `token:      ${masked(config.token)}`,
    `corpId:     ${config.corpId ?? "未设置"}`,
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

/** 清除 .env.local 中的完整登录凭据（保留其他配置行）。 */
export function runLoginClear(path = envLocalPath()): void {
  if (!existsSync(path)) {
    process.stdout.write("尚未保存过本地凭据，无需清除。\n");
  } else {
    const credentialKeys = new Set(["INVEST_TOKEN", "INVEST_OPERATOR_ID", "INVEST_OPER_NO", "INVEST_JSESSIONID"]);
    const lines = readFileSync(path, "utf8")
      .split(/\r?\n/)
      .filter((line) => {
        const eq = line.indexOf("=");
        if (eq <= 0) return true;
        return !credentialKeys.has(line.slice(0, eq).trim());
      })
      .filter((line, index, all) => line.length > 0 || index < all.length - 1);
    const meaningful = lines.some((line) => line.trim().length > 0);
    if (!meaningful) {
      rmSync(path);
    } else {
      writeFileSync(path, `${lines.join("\n").replace(/\n+$/, "")}\n`, { mode: 0o600 });
      chmodSync(path, 0o600);
    }
    process.stdout.write(`已从 ${path} 移除本地登录凭据。重新登录：npm --prefix cli run cli -- login send --phone <手机号>\n`);
  }
  const envCredentialKeys = ["INVEST_OPERATOR_ID", "INVEST_TOKEN", "INVEST_OPER_NO", "INVEST_JSESSIONID"]
    .filter((key) => Boolean(process.env[key]?.trim()));
  if (envCredentialKeys.length > 0) {
    process.stdout.write(`注意：当前进程仍由环境变量提供 ${envCredentialKeys.join("、")}；login clear 无法修改父 shell。请 unset 这些变量，否则状态可能仍显示已登录或半登录。\n`);
  }
}
