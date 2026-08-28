import { writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { sendLoginMsgCode, loginWithMsgCode } from "../api/endpoints.js";
import type { LoginResult } from "../api/endpoints.js";
import type { InvestConfig } from "../config.js";
import { envLocalPath, peekConfig } from "../config.js";

/** CLI 顶层 code !== 200 视为失败（网关响应无业务 success 字段时兜底）。 */

export async function runLoginSend(config: InvestConfig, options: { phone: string }): Promise<void> {
  const phone = options.phone.trim();
  if (!/^1\d{10}$/.test(phone)) {
    throw new Error(`--phone 应为 11 位手机号，收到：${phone}`);
  }
  await sendLoginMsgCode(config, phone);
  process.stdout.write(`验证码已发送至 ${phone.slice(0, 3)}****${phone.slice(7)}，请查收短信。\n`);
  process.stdout.write(`收到后执行：npm run cli -- login verify --phone ${phone} --msg-code <验证码>\n`);
}

/** 把凭据写入 cli/.env.local（已 gitignore）。重复字段整行替换，未知行保留。 */
export function saveCredentialsToEnvLocal(result: LoginResult): void {
  const path = envLocalPath();
  const updates = new Map<string, string>([
    ["INVEST_OPERATOR_ID", result.operNo],
    ["INVEST_TOKEN", result.token],
  ]);

  let lines: string[] = [];
  if (existsSync(path)) {
    lines = readFileSync(path, "utf8").split(/\r?\n/);
  }
  const seen = new Set<string>();
  lines = lines.map((line) => {
    const eq = line.indexOf("=");
    if (eq <= 0) return line;
    const key = line.slice(0, eq).trim();
    if (!updates.has(key)) return line;
    seen.add(key);
    return `${key}=${updates.get(key)}`;
  });
  for (const [key, value] of updates) {
    if (!seen.has(key)) lines.push(`${key}=${value}`);
  }
  writeFileSync(path, `${lines.join("\n")}\n`, { mode: 0o600 });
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
  const masked = `${result.token.slice(0, 12)}...${result.token.slice(-6)}`;
  process.stdout.write(`登录成功，凭据已保存到 ${envLocalPath()}（已 gitignore）：\n`);
  process.stdout.write(`  operNo: ${result.operNo}\n`);
  process.stdout.write(`  token:  ${masked}\n`);
  process.stdout.write(`后续命令无需再传 INVEST_TOKEN/INVEST_OPERATOR_ID 环境变量；token 过期后请重新 login send → verify。\n`);
}

export function runLoginStatus(): void {
  const config = peekConfig();
  const path = envLocalPath();
  const hasFile = existsSync(path);
  const source = config.token
    ? hasFile && !process.env["INVEST_TOKEN"] ? "cli/.env.local" : "环境变量"
    : "无";
  const masked = (value?: string) => (value ? `<已设置，长度 ${value.length}>` : "未设置");
  const lines = [
    `凭据来源：${source}（${path}）`,
    `baseUrl:    ${config.baseUrl}`,
    `operatorId: ${config.operatorId || "未设置"}`,
    `token:      ${masked(config.token)}`,
    `corpId:     ${config.corpId ?? "未设置"}`,
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

/** 清除 .env.local 中的 token（保留其他行）。 */
export function runLoginClear(): void {
  const path = envLocalPath();
  if (!existsSync(path)) {
    process.stdout.write("尚未保存过凭据，无需清除。\n");
    return;
  }
  const lines = readFileSync(path, "utf8").split(/\r?\n/).filter((line) => !line.startsWith("INVEST_TOKEN="));
  if (lines.length === 0) {
    rmSync(path);
  } else {
    writeFileSync(path, `${lines.join("\n")}\n`, { mode: 0o600 });
  }
  process.stdout.write(`已从 ${path} 移除 token。重新登录：npm run cli -- login send --phone <手机号>\n`);}
