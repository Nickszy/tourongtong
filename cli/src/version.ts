import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface InvestPackageManifest {
  name: string;
  version: string;
  description?: string;
}

function readPackageManifest(): InvestPackageManifest {
  const here = dirname(fileURLToPath(import.meta.url));
  const packagePath = join(here, "..", "package.json");
  const parsed = JSON.parse(readFileSync(packagePath, "utf8")) as Partial<InvestPackageManifest>;
  if (typeof parsed.name !== "string" || typeof parsed.version !== "string") {
    throw new Error(`CLI package.json 缺少 name/version：${packagePath}`);
  }
  return { name: parsed.name, version: parsed.version, description: parsed.description };
}

const manifest = readPackageManifest();

/** CLI 与 Skill 使用同一个语义版本；发布时只修改 cli/package.json 与 SKILL.md frontmatter。 */
export const CLI_NAME = manifest.name;
export const CLI_VERSION = manifest.version;
export const CLI_DESCRIPTION = manifest.description ?? "投融通（IMS）安全操作 CLI";
