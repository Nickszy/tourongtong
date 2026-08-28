import { afterEach, describe, expect, it } from "vitest";
import { buildProgram } from "../src/main.js";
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

  it("project 子命令树完整（rename/create/delete）", () => {
    const program = buildProgram();
    const projectCmd = program.commands.find((command) => command.name() === "project");
    const names = projectCmd?.commands.map((command) => command.name()).sort();
    expect(names).toEqual(["create", "delete", "list", "rename"]);
    for (const name of ["create", "delete", "rename"]) {
      const sub = projectCmd?.commands.find((command) => command.name() === name);
      const apply = sub?.options.find((option) => option.flags.includes("--apply"));
      expect(apply?.defaultValue).toBe(false);
    }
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
