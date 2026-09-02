import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const skill = readFileSync(join(repoRoot, ".claude", "skills", "invest-biz-ops", "SKILL.md"), "utf8");
const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
const packageJson = JSON.parse(readFileSync(join(repoRoot, "cli", "package.json"), "utf8")) as { version: string };

describe("Skill customer orchestration", () => {
  it("版本与 CLI 一致并使用仓库相对路径", () => {
    expect(skill).toContain(`version: ${packageJson.version}`);
    expect(skill).toContain('cliLocation: "cli"');
    expect(skill).not.toContain("/Users/");
  });

  it("包含首次登录状态机、过期处理、一次欢迎和原始请求确认边界", () => {
    expect(skill).toContain("每个会话的首个投融通请求先检查登录状态");
    expect(skill).toContain("login status --output json");
    expect(skill).toContain("只询问客户的 11 位手机号");
    expect(skill).toContain("再请客户输入短信验证码");
    expect(skill).toContain("每个会话只展示一次");
    expect(skill).toContain("当前共有 N 个直投项目");
    expect(skill).toContain("不重试旧 token");
    expect(skill).toContain("最初业务请求");
    expect(skill).toContain("不得向客户声称已经可用");
  });

  it("README 明确完整仓库、npm ci、自检、本地数据和卸载", () => {
    expect(readme).toContain("唯一支持的安装方式");
    expect(readme).toContain("npm --prefix cli ci");
    expect(readme).toContain("npm --prefix cli run self-check");
    expect(readme).toContain("cli/.env.local");
    expect(readme).toContain("cli/snapshots/");
    expect(readme).toContain("卸载或清理");
  });
});
