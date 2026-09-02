import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildProgram } from "../src/main.js";
import { getLoginStatus, runLoginClear, runLoginSend, runLoginVerify, saveCredentialsToEnvLocal } from "../src/commands/login.js";
import { buildYunShenChuProfileFormJson, createYunShenChuProfilePlan } from "../src/commands/project.js";
import { loadConfig, MissingConfigError, peekConfig } from "../src/config.js";
import { renderCsv, renderTable, parseOutputFormat, toRows } from "../src/output.js";

const ENV_KEYS = ["INVEST_BASE_URL", "INVEST_OPERATOR_ID", "INVEST_TOKEN", "INVEST_CORP_ID", "INVEST_OPER_NO", "INVEST_JSESSIONID"] as const;

const savedEnv: Record<string, string | undefined> = {};

function captureEnv() {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
}

function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}

function withEnv<T>(env: Record<string, string>, run: () => T): T {
  captureEnv();
  try {
    for (const key of ENV_KEYS) delete process.env[key];
    // 本地可能存在真实凭据 .env.local（login verify 生成），测试统一禁用文件加载保证可重复。
    process.env["INVEST_NO_ENV_LOCAL"] = "1";
    Object.assign(process.env, env);
    return run();
  } finally {
    restoreEnv();
  }
}

describe("config", () => {
  it("缺少认证变量抛 MissingConfigError", () => {
    expect(() => withEnv({}, () => loadConfig())).toThrow(MissingConfigError);
  });

  it("peekConfig 不抛错并应用默认 baseUrl", () => {
    const config = withEnv({}, () => peekConfig());
    expect(config.baseUrl).toBe("https://ims.hzbank.com.cn:9110");
  });

  it("读取环境变量并去除 baseUrl 尾部斜杠", () => {
    const config = withEnv(
      {
        INVEST_BASE_URL: "https://x.example.com:9110/",
        INVEST_OPERATOR_ID: "test",
        INVEST_TOKEN: "tok",
      },
      () => loadConfig(),
    );
    expect(config.baseUrl).toBe("https://x.example.com:9110");
    expect(config.operatorId).toBe("test");
  });
});

describe("登录凭据文件", () => {
  it("覆盖已有文件时收紧为 0600 且不输出/保存旧凭据", () => {
    const dir = mkdtempSync(join(tmpdir(), "invest-cli-login-"));
    const path = join(dir, ".env.local");
    writeFileSync(path, "INVEST_BASE_URL=https://example.test\nINVEST_TOKEN=old\nINVEST_OPER_NO=old-user\nINVEST_JSESSIONID=stale-session\n", { mode: 0o644 });
    saveCredentialsToEnvLocal({ operNo: "tester", token: "new-secret-token", raw: {} }, path);
    const text = readFileSync(path, "utf8");
    expect(text).toContain("INVEST_OPERATOR_ID=tester");
    expect(text).toContain("INVEST_OPER_NO=tester");
    expect(text).toContain("INVEST_TOKEN=new-secret-token");
    expect(text).not.toContain("INVEST_TOKEN=old");
    expect(text).not.toContain("stale-session");
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("结构化状态覆盖无凭据、半登录和完整凭据且不包含密钥内容", () => {
    expect(withEnv({}, () => getLoginStatus())).toMatchObject({
      authenticated: false,
      credentialSource: "无",
      operatorIdPresent: false,
      tokenPresent: false,
    });
    expect(withEnv({ INVEST_TOKEN: "token-only" }, () => getLoginStatus())).toMatchObject({
      authenticated: false,
      credentialSource: "环境变量",
      operatorIdPresent: false,
      tokenPresent: true,
    });
    const status = withEnv({ INVEST_OPERATOR_ID: "tester", INVEST_TOKEN: "super-secret" }, () => getLoginStatus());
    expect(status.authenticated).toBe(true);
    expect(JSON.stringify(status)).not.toContain("super-secret");
    expect(status).not.toHaveProperty("token");
    expect(status).not.toHaveProperty("operatorId");
  });

  it("手机号和验证码非法时在网络请求前拒绝", async () => {
    const anon = { baseUrl: "https://example.test", operatorId: "", token: "" };
    await expect(runLoginSend(anon, { phone: "123" })).rejects.toThrow(/11 位手机号/);
    await expect(runLoginVerify(anon, { phone: "13800001111", msgCode: "abc" })).rejects.toThrow(/4-8 位数字/);
  });

  it("clear 能删除等号两侧带空格的全部登录字段并保留非凭据配置", () => {
    const dir = mkdtempSync(join(tmpdir(), "invest-cli-clear-"));
    const path = join(dir, ".env.local");
    writeFileSync(path, [
      "INVEST_BASE_URL=https://example.test",
      "INVEST_OPERATOR_ID = tester",
      "INVEST_TOKEN = secret",
      "INVEST_OPER_NO=tester",
      "INVEST_JSESSIONID = session",
      "",
    ].join("\n"), { mode: 0o644 });
    runLoginClear(path);
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, "utf8")).toBe("INVEST_BASE_URL=https://example.test\n");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(getLoginStatus({ INVEST_NO_ENV_LOCAL: "1" })).toMatchObject({ authenticated: false });
  });
});

describe("output", () => {
  it("parseOutputFormat 校验取值", () => {
    expect(parseOutputFormat("json")).toBe("json");
    expect(() => parseOutputFormat("xml")).toThrow();
  });

  it("toRows 支持候选键与嵌套路径", () => {
    const rows = toRows(
      [{ __config__: { label: "项目全称" }, __vModel__: "f1" }, { label: "兜底", required: false }],
      [
        { header: "名称", keys: ["__config__.label", "label"] },
        { header: "必填", keys: ["__config__.required", "required"] },
      ],
    );
    expect(rows[0]).toEqual(["项目全称", ""]);
    expect(rows[1]).toEqual(["兜底", "false"]);
  });

  it("renderTable 对 CJK 对齐且包含分隔线", () => {
    const text = renderTable(["项目编号", "名称"], [["1", "测试项目"]]);
    expect(text.split("\n")).toHaveLength(3);
    expect(text).toContain("--");
  });

  it("renderCsv 转义逗号与引号", () => {
    const csv = renderCsv(["a", "b"], [['含"引号', "含,逗号"]]);
    expect(csv.split("\n")[1]).toBe('"含""引号","含,逗号"');
  });
});

describe("CLI 合约", () => {
  it("--help 无认证可运行且包含全部命令组", async () => {
    const program = buildProgram();
    // --help 会走 outputHelp -> _exit；用 throw 而不是真正退出
    const helpExit = new Error("HELP_EXIT");
    program.exitOverride((_) => {
      throw helpExit;
    });
    program.commands.forEach((command) => command.exitOverride((_) => {
      throw helpExit;
    }));
    const chunks: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: unknown) => {
      chunks.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      await program.parseAsync(["--help"], { from: "user" });
      expect.unreachable();
    } catch (error) {
      if (error !== helpExit) throw error;
    } finally {
      process.stdout.write = write;
    }
    const help = chunks.join("");
    expect(help).toContain("project");
    expect(help).toContain("form");
    expect(help).toContain("cashflow");
    expect(help).toContain("valuation");
    expect(help).toContain("config");
  });

  it("config 不显示 token 的任何片段", async () => {
    await withEnv({ INVEST_OPERATOR_ID: "t", INVEST_TOKEN: "short1t123" }, async () => {
      const program = buildProgram();
      const chunks: string[] = [];
      const output = process.stdout.write;
      process.stdout.write = ((chunk: unknown) => {
        chunks.push(String(chunk));
        return true;
      }) as typeof process.stdout.write;
      try {
        await program.parseAsync(["config"], { from: "user" });
      } finally {
        process.stdout.write = output;
      }
      const text = chunks.join("");
      expect(text).not.toContain("short1");
      expect(text).not.toContain("t123");
      expect(text).toContain("<已设置，长度 10>");
    });
  });

  it("缺认证时查询命令报 MissingConfigError", async () => {
    await expect(async () => {
      await withEnv({}, async () => {
        const program = buildProgram();
        program.exitOverride();
        program.commands.forEach((command) => command.exitOverride());
        await program.parseAsync(["project", "list"], { from: "user" });
      });
    }).rejects.toThrow(MissingConfigError);
  });

  it("日期参数格式校验", async () => {
    await expect(async () => {
      await withEnv({ INVEST_OPERATOR_ID: "t", INVEST_TOKEN: "tok" }, async () => {
        const program = buildProgram();
        program.exitOverride();
        program.commands.forEach((command) => command.exitOverride());
        await program.parseAsync(
          ["cashflow", "list", "--counter-cash-flow-type", "18", "--counter-party-id", "x", "--start-date", "20260301", "--end-date", "2026-05-08"],
          { from: "user" },
        );
      });
    }).rejects.toThrow(/日期格式/);
  });

  it("cashflow list 的 --counter-cash-flow-type 为可选（省略=查询全量类型）", async () => {
    const program = buildProgram();
    const cashflowCmd = program.commands.find((command) => command.name() === "cashflow");
    const listCmd = cashflowCmd?.commands.find((command) => command.name() === "list");
    const typeOpt = listCmd?.options.find((option) => option.flags.includes("--counter-cash-flow-type"));
    expect(typeOpt?.mandatory).toBe(false);
    expect(typeOpt?.defaultValue).toBe("");
    const partyOpt = listCmd?.options.find((option) => option.flags.includes("--counter-party-id"));
    expect(partyOpt?.mandatory).toBe(true);
  });

  it("valuation add/update 都要求明确项目估值", () => {
    const program = buildProgram();
    const valuationCmd = program.commands.find((command) => command.name() === "valuation");
    const updateCmd = valuationCmd?.commands.find((command) => command.name() === "update");
    const addCmd = valuationCmd?.commands.find((command) => command.name() === "add");
    expect(updateCmd?.options.find((option) => option.long === "--from-project-valuation")?.mandatory).toBe(true);
    expect(updateCmd?.options.find((option) => option.long === "--project-valuation")?.mandatory).toBe(true);
    expect(addCmd?.options.find((option) => option.long === "--project-valuation")?.mandatory).toBe(true);
  });

  it("project profile 要求项目编号且默认预览", () => {
    const program = buildProgram();
    const projectCmd = program.commands.find((command) => command.name() === "project");
    const profileCmd = projectCmd?.commands.find((command) => command.name() === "profile");
    expect(profileCmd).toBeDefined();
    const projectNoOpt = profileCmd?.options.find((option) => option.flags.includes("--project-no"));
    const applyOpt = profileCmd?.options.find((option) => option.flags.includes("--apply"));
    expect(projectNoOpt?.mandatory).toBe(true);
    expect(applyOpt?.defaultValue).toBe(false);
  });

  it("project create 的企业主数据标识为必填且默认预览", () => {
    const program = buildProgram();
    const projectCmd = program.commands.find((command) => command.name() === "project");
    const createCmd = projectCmd?.commands.find((command) => command.name() === "create");
    expect(createCmd?.options.find((option) => option.long === "--company-no")?.mandatory).toBe(true);
    expect(createCmd?.options.find((option) => option.long === "--apply")?.defaultValue).toBe(false);
  });

  it("login status 提供 JSON 状态且不泄露 token", async () => {
    await withEnv({ INVEST_OPERATOR_ID: "tester", INVEST_TOKEN: "secret-token-value" }, async () => {
      const program = buildProgram();
      const chunks: string[] = [];
      const output = process.stdout.write;
      process.stdout.write = ((chunk: unknown) => {
        chunks.push(String(chunk));
        return true;
      }) as typeof process.stdout.write;
      try {
        await program.parseAsync(["login", "status", "--output", "json"], { from: "user" });
      } finally {
        process.stdout.write = output;
      }
      const text = chunks.join("");
      expect(text).not.toContain("secret-token-value");
      expect(JSON.parse(text)).toMatchObject({
        authenticated: true,
        credentialSource: "环境变量",
        operatorIdPresent: true,
        tokenPresent: true,
      });
    });
  });

  it("login status 缺任一核心凭据时为未登录", async () => {
    await withEnv({ INVEST_TOKEN: "token-only" }, async () => {
      const program = buildProgram();
      const chunks: string[] = [];
      const output = process.stdout.write;
      process.stdout.write = ((chunk: unknown) => {
        chunks.push(String(chunk));
        return true;
      }) as typeof process.stdout.write;
      try {
        await program.parseAsync(["login", "status", "--output", "json"], { from: "user" });
      } finally {
        process.stdout.write = output;
      }
      expect(JSON.parse(chunks.join(""))).toMatchObject({
        authenticated: false,
        operatorIdPresent: false,
        tokenPresent: true,
      });
    });
  });

  it("login send 只要求手机号（operNo 是登录结果，不是输入）", () => {
    const program = buildProgram();
    const loginCmd = program.commands.find((command) => command.name() === "login");
    const sendCmd = loginCmd?.commands.find((command) => command.name() === "send");
    expect(sendCmd).toBeDefined();
    const flagNames = sendCmd?.options.map((option) => option.long);
    expect(flagNames).toEqual(["--phone"]);
    expect(sendCmd?.options[0]?.mandatory).toBe(true);
  });

  it("login verify 只要求手机号 + 验证码", () => {
    const program = buildProgram();
    const loginCmd = program.commands.find((command) => command.name() === "login");
    const verifyCmd = loginCmd?.commands.find((command) => command.name() === "verify");
    expect(verifyCmd).toBeDefined();
    const flagNames = verifyCmd?.options.map((option) => option.long);
    expect(flagNames).toEqual(["--phone", "--msg-code"]);
    expect(verifyCmd?.options.every((option) => option.mandatory)).toBe(true);
  });
});

describe("云深处概况更新保护", () => {
  const emptyForm = {
    "investmanage_common.im_invest_subject_matter_a1.establish_date": "",
    "investmanage_common.im_invest_subject_matter_a1.company_registered_capital": null,
    "investmanage_common.im_invest_subject_matter_a1.company_place": [],
    "investmanage_common.im_sub_project_info_a1.project_location": [],
    "investmanage_common.im_invest_subject_matter_a1.company_industry": [],
    "investmanage_common.im_project_base_info_a1.industry_category": [],
    "investmanage_common.im_sub_project_info_a1.industry_category": [],
    "investmanage_common.im_project_base_info_a1.main_operations_or_products": "",
    "investmanage_common.im_sub_project_info_a1.main_product": "",
    "investmanage_common.im_sub_project_info_a1.project_desc": "",
    untouched: { attachments: ["keep"] },
  };

  it("只计划填充空字段，保留未关联字段", () => {
    const plan = createYunShenChuProfilePlan("P1", emptyForm, false);
    expect(plan.mode).toBe("dry-run");
    expect(plan.changes.map((change) => change.field)).toEqual([
      "成立时间", "注册资本（万元）", "注册地", "项目所在地", "所属行业", "主营业务", "项目简介",
    ]);
    const saved = buildYunShenChuProfileFormJson(emptyForm, plan);
    expect(saved.untouched).toEqual({ attachments: ["keep"] });
    expect(saved["investmanage_common.im_invest_subject_matter_a1.establish_date"]).toBe("2017-11-28");
    expect(saved["investmanage_common.im_invest_subject_matter_a1.company_place"]).toEqual(["33", "3301", "330106"]);
    expect(saved["investmanage_common.im_invest_subject_matter_a1.company_industry"]).toEqual(["16", "17", "05"]);
  });

  it("目标字段已有不同非空值时拒绝覆盖", () => {
    const existing = { ...emptyForm, "investmanage_common.im_sub_project_info_a1.main_product": "人工维护内容" };
    expect(() => createYunShenChuProfilePlan("P1", existing, false)).toThrow(/已有非空值且与计划不同/);
  });

  it("写入前并发变化为不同非空值时拒绝覆盖", () => {
    const plan = createYunShenChuProfilePlan("P1", emptyForm, true);
    const changed = { ...emptyForm, "investmanage_common.im_invest_subject_matter_a1.establish_date": "2018-01-01" };
    expect(() => buildYunShenChuProfileFormJson(changed, plan)).toThrow(/并发校验失败/);
  });
});

afterEach(() => {
  restoreEnv();
});
