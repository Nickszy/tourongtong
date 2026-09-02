#!/usr/bin/env node
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const cliDir = join(repoRoot, "cli");
const cliPackagePath = join(cliDir, "package.json");
const cliLockPath = join(cliDir, "package-lock.json");
const skillPath = join(repoRoot, ".claude", "skills", "invest-biz-ops", "SKILL.md");

function fail(message) {
  process.stderr.write(`自检失败：${message}\n`);
  process.exit(1);
}

for (const [label, path] of [
  ["cli/package.json", cliPackagePath],
  ["cli/package-lock.json", cliLockPath],
  [".claude/skills/invest-biz-ops/SKILL.md", skillPath],
]) {
  if (!existsSync(path)) fail(`缺少 ${label}。仅支持完整克隆仓库，不能只复制 SKILL.md。`);
}

const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
if (!Number.isInteger(nodeMajor) || nodeMajor < 20) {
  fail(`当前 Node.js ${process.versions.node}，需要 Node.js 20 或更高版本`);
}

const cliPackage = JSON.parse(readFileSync(cliPackagePath, "utf8"));
const lock = JSON.parse(readFileSync(cliLockPath, "utf8"));
const lockPackage = lock?.packages?.[""];
if (cliPackage.version !== lock.version || cliPackage.version !== lockPackage?.version) {
  fail(`CLI package/lockfile 版本不一致（package=${cliPackage.version}，lock=${lock.version ?? "缺失"}）`);
}

const skillText = readFileSync(skillPath, "utf8");
const frontmatter = skillText.match(/^---\s*\n([\s\S]*?)\n---/);
if (!frontmatter) fail("SKILL.md 缺少 YAML frontmatter");
const skillVersion = frontmatter[1]?.match(/^version:\s*["']?([^"'\s]+)["']?\s*$/m)?.[1];
const cliLocation = frontmatter[1]?.match(/^\s*cliLocation:\s*["']?([^"'\n]+)["']?\s*$/m)?.[1]?.trim();
if (!skillVersion) fail("SKILL.md frontmatter 缺少 version");
if (skillVersion !== cliPackage.version) {
  fail(`Skill/CLI 版本不兼容（Skill=${skillVersion}，CLI=${cliPackage.version}）。请更新完整仓库后重新执行 npm --prefix cli ci。`);
}
if (cliLocation !== "cli") {
  fail(`Skill cliLocation 必须为仓库相对路径 cli，收到：${cliLocation ?? "缺失"}`);
}

function runCli(args) {
  const result = spawnSync(process.execPath, [join(cliDir, "node_modules", "tsx", "dist", "cli.mjs"), join(cliDir, "src", "main.ts"), ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    env: { ...process.env },
  });
  if (result.status !== 0) {
    fail(`invest-cli ${args.join(" ")} 运行失败\n${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

const help = runCli(["--help"]);
if (!help.includes("invest-cli")) fail("invest-cli --help 输出异常");
const version = runCli(["--version"]).trim();
if (version !== cliPackage.version) fail(`CLI 运行版本 ${version} 与 package ${cliPackage.version} 不一致`);

const statusText = runCli(["login", "status", "--output", "json"]);
let status;
try {
  status = JSON.parse(statusText);
} catch {
  fail("login status --output json 未返回合法 JSON");
}
for (const field of ["authenticated", "credentialSource", "baseUrl", "operatorIdPresent", "tokenPresent"]) {
  if (!(field in status)) fail(`登录状态缺少字段 ${field}`);
}
const serialized = JSON.stringify(status);
const configuredToken = process.env.INVEST_TOKEN?.trim();
if (configuredToken && serialized.includes(configuredToken)) fail("登录状态泄露了 INVEST_TOKEN");
if ("token" in status || "operatorId" in status) fail("登录状态不得返回 token/operatorId 内容字段");

process.stdout.write(`${JSON.stringify({
  ok: true,
  repositoryRoot: repoRoot,
  cliVersion: cliPackage.version,
  skillVersion,
  authenticated: status.authenticated,
  credentialSource: status.credentialSource,
}, null, 2)}\n`);
