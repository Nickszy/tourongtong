import { Command } from "commander";
import { loadConfig, peekConfig, DEFAULT_BASE_URL } from "./config.js";
import { parseOutputFormat } from "./output.js";
import { runProjectCreate, runProjectDelete, runProjectList, runProjectRename, runYunShenChuProfileUpdate } from "./commands/project.js";
import { runFormFields, runFormSchema } from "./commands/form.js";
import { runCashFlowAdd, runCashFlowDelete, runCashFlowList, runCashFlowUpdate } from "./commands/cashflow.js";
import { runValuationAdd, runValuationDelete, runValuationDetail, runValuationList, runValuationUpdate } from "./commands/valuation.js";
import { runLoginSend, runLoginVerify, runLoginStatus, runLoginClear } from "./commands/login.js";
import { rejectPendingAccountExecution, runAccountContractStatus } from "./commands/account.js";
import { CLI_DESCRIPTION, CLI_VERSION } from "./version.js";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value: string, optionName: string): string {
  if (!DATE_PATTERN.test(value)) {
    throw new Error(`${optionName} 日期格式应为 yyyy-MM-dd，收到：${value}`);
  }
  return value;
}

function parsePositiveInt(value: string, optionName: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${optionName} 应为正整数，收到：${value}`);
  }
  return parsed;
}

export function buildProgram(): Command {
  const program = new Command();

  program
    .name("invest-cli")
    .description(CLI_DESCRIPTION)
    .version(CLI_VERSION);

  const project = program.command("project").description("项目池");
  project
    .command("list")
    .description("分页查询直投项目列表")
    .option("--page <number>", "页码，从 1 开始", (value) => parsePositiveInt(value, "--page", 1), 1)
    .option("--page-size <number>", "每页条数", (value) => parsePositiveInt(value, "--page-size", 10), 10)
    .option("--project-name <text>", "项目名称筛选")
    .option("--company-name <text>", "被投企业名称筛选")
    .option("--project-flow <code>", "项目流程筛选")
    .option("--project-progress <code>", "项目进度筛选")
    .option("--project-member <text>", "项目成员筛选")
    .option("--output <format>", "输出格式 table|json|csv", "table")
    .action(async (options) => {
      const config = loadConfig();
      await runProjectList(config, { ...options, output: parseOutputFormat(options.output) });
    });
  project
    .command("rename")
    .description("按项目编号安全预览项目改名（默认预览）")
    .requiredOption("--project-no <no>", "项目编号（精确匹配）")
    .requiredOption("--from <name>", "当前项目名称，用于并发校验")
    .requiredOption("--to <name>", "目标项目名称")
    .option("--apply", "显式授权写入；契约不完整时仍会拒绝", false)
    .action(async (options) => {
      const config = loadConfig();
      await runProjectRename(config, options);
    });
  project
    .command("profile")
    .description("按已确认公开信息安全补齐云深处项目概况（默认预览，仅填空字段）")
    .requiredOption("--project-no <no>", "项目编号（仅接受当前名称为“云深处”的项目）")
    .option("--apply", "显式授权写入；仅填空并在写后复读校验", false)
    .action(async (options) => {
      const config = loadConfig();
      await runYunShenChuProfileUpdate(config, options);
    });
  project
    .command("create")
    .description("新增直投项目储备（flowType=2，高危：真实创建项目；默认预览）")
    .requiredOption("--project-name <name>", "项目简称")
    .requiredOption("--company-full-name <name>", "被投企业全称")
    .requiredOption("--company-no <no>", "企业编号（系统选企业时生成的 company_no）")
    .requiredOption("--company-section <code>", "企业板块两位编码（抓包样例 2=深主板）")
    .requiredOption("--establish-date <date>", "企业成立时间 yyyy-MM-dd")
    .requiredOption("--registered-capital <amount>", "注册资本(万)")
    .requiredOption("--place <codes>", "注册地省/市/区三级编码，逗号分隔（如 12,1201,120104）")
    .requiredOption("--project-charge <json>", "项目负责人三元组 JSON（如 '[\"T200000000\",\"T2O...\",\"operNo\"]'）")
    .option("--apply", "显式授权创建（真实新增项目并进入储备流程）", false)
    .action(async (options) => {
      const config = loadConfig();
      await runProjectCreate(config, {
        ...options,
        establishDate: parseDate(options.establishDate, "--establish-date"),
      });
    });

  project
    .command("delete")
    .description("删除项目（高危不可逆；默认预览，删除前确认编号存在且唯一，删除后复读）")
    .requiredOption("--project-no <no>", "项目编号（由 project list 查得）")
    .option("--apply", "显式授权删除", false)
    .action(async (options) => {
      const config = loadConfig();
      await runProjectDelete(config, options);
    });

  const form = program.command("form").description("工作流表单模型");
  form
    .command("schema")
    .description("查询表单模型配置（conf + 字段解析统计）")
    .option("--flow-type <code>", "流程类型", "2")
    .option("--step-flag <flag>", "步骤标识")
    .option("--flow-node <node>", "流程节点")
    .action(async (options) => {
      const config = loadConfig();
      await runFormSchema(config, options);
    });
  form
    .command("fields")
    .description("解析并列出表单字段")
    .option("--flow-type <code>", "流程类型", "2")
    .option("--step-flag <flag>", "步骤标识")
    .option("--flow-node <node>", "流程节点")
    .option("--output <format>", "输出格式 table|json|csv", "table")
    .action(async (options) => {
      const config = loadConfig();
      await runFormFields(config, { ...options, output: parseOutputFormat(options.output) });
    });

  const account = program.command("account").description("账户契约状态（当前待抓包；只生成前置计划，不访问真实账户接口）");
  account
    .command("plan")
    .description("展示账户匹配/创建 → 现金流的完整待契约计划；默认不写入")
    .requiredOption("--owner-id <id>", "账户所属主体稳定标识")
    .requiredOption("--owner-type <type>", "账户所属主体类型")
    .option("--account-type <type>", "账户类型")
    .option("--account-no <no>", "期望账户号")
    .option("--with-cashflow", "在计划中同时展示后续现金流步骤", false)
    .option("--apply", "尝试正式执行（当前一定失败关闭）", false)
    .action((options) => {
      const input = {
        ownerId: options.ownerId,
        ownerType: options.ownerType,
        accountType: options.accountType,
        accountNo: options.accountNo,
        includeCashFlowStep: options.withCashflow === true,
      };
      if (options.apply) rejectPendingAccountExecution(input);
      runAccountContractStatus(input);
    });

  const cashflow = program.command("cashflow").description("现金流");
  cashflow
    .command("list")
    .description("分页查询投资人现金流明细；不传 --counter-cash-flow-type（或传空串）时查询该对手方全量类型")
    .option("--counter-cash-flow-type <code>", "对手方现金流类型编码；省略或传空串=全量（编码字典见 ims_cash_flow_relation，示例 2/3-1/3-2）", "")
    .requiredOption("--counter-party-id <id>", "交易对手 ID")
    .requiredOption("--start-date <date>", "交易开始日期 yyyy-MM-dd")
    .requiredOption("--end-date <date>", "交易结束日期 yyyy-MM-dd")
    .option("--deal-date <date>", "精确交易日期 yyyy-MM-dd")
    .option("--counter-party-type <code>", "交易对手类型")
    .option("--account-type <code>", "账户类型")
    .option("--model-flag <flag>", "模式标识", "2")
    .option("--page <number>", "页码，从 1 开始", (value) => parsePositiveInt(value, "--page", 1), 1)
    .option("--page-size <number>", "每页条数", (value) => parsePositiveInt(value, "--page-size", 10), 10)
    .option("--output <format>", "输出格式 table|json|csv", "table")
    .action(async (options) => {
      const config = loadConfig();
      await runCashFlowList(config, {
        ...options,
        startDate: parseDate(options.startDate, "--start-date"),
        endDate: parseDate(options.endDate, "--end-date"),
        dealDate: options.dealDate ? parseDate(options.dealDate, "--deal-date") : undefined,
        output: parseOutputFormat(options.output),
      });
    });

  cashflow
    .command("add")
    .description("新增现金流记录（multipart 契约；默认预览）")
    .requiredOption("--counter-party-id <id>", "交易对手 ID（直投项目即项目编号）")
    .requiredOption("--counter-party-full-name <name>", "交易对手全称（项目列表 companyName）")
    .requiredOption("--deal-date <date>", "交易日期 yyyy-MM-dd")
    .requiredOption("--deal-amt <amount>", "交易金额")
    .requiredOption("--counter-cash-flow-type <code>", "现金流类型编码（如 18）")
    .requiredOption("--entity-id <id>", "资金主体编号（如基金/主体 projectNo）")
    .requiredOption("--entity-full-name <name>", "资金主体全称")
    .option("--entity-account-no <no>", "资金主体账户号；缺失时当前只生成待抓包账户计划")
    .option("--counter-party-account-no <no>", "对手方账户号；缺失时当前只生成待抓包账户计划")
    .option("--counter-party-account-name <name>", "对手方账户名称（仅预览展示）")
    .option("--account-type <code>", "账户类型编码（抓包固定 2=托管户）", "2")
    .option("--remark <text>", "备注", "")
    .option("--apply", "显式授权写入", false)
    .action(async (options) => {
      const config = loadConfig();
      await runCashFlowAdd(config, {
        ...options,
        dealDate: parseDate(options.dealDate, "--deal-date"),
      });
    });
  cashflow
    .command("update")
    .description("按 id 安全修改现金流金额（除金额外全字段取服务器当前值；默认预览）")
    .requiredOption("--counter-party-id <id>", "交易对手 ID（直投项目即项目编号）")
    .requiredOption("--cash-flow-id <id>", "现金流记录 id（由 cashflow list 查得）", (value) => parsePositiveInt(value, "--cash-flow-id", 1))
    .requiredOption("--from <amount>", "当前金额，用于并发校验")
    .requiredOption("--to <amount>", "目标金额")
    .option("--apply", "显式授权写入", false)
    .action(async (options) => {
      const config = loadConfig();
      await runCashFlowUpdate(config, options);
    });

  cashflow
    .command("delete")
    .description("按 id 删除现金流记录（高危不可逆；默认预览，--expect-date 并发保护）")
    .requiredOption("--counter-party-id <id>", "交易对手 ID（直投项目即项目编号）")
    .requiredOption("--cash-flow-id <id>", "现金流记录 id（由 cashflow list 查得）", (value) => parsePositiveInt(value, "--cash-flow-id", 1))
    .option("--expect-date <date>", "预期交易日期 yyyy-MM-dd，与服务器当前值不符时拒绝（并发保护）")
    .option("--apply", "显式授权删除", false)
    .action(async (options) => {
      const config = loadConfig();
      await runCashFlowDelete(config, {
        ...options,
        expectDate: options.expectDate ? parseDate(options.expectDate, "--expect-date") : undefined,
      });
    });

  const valuation = program.command("valuation").description("项目估值");
  valuation
    .command("list")
    .description("分页查询项目估值记录")
    .requiredOption("--project-no <no>", "项目编号")
    .option("--page <number>", "页码，从 1 开始", (value) => parsePositiveInt(value, "--page", 1), 1)
    .option("--page-size <number>", "每页条数", (value) => parsePositiveInt(value, "--page-size", 20), 20)
    .option("--output <format>", "输出格式 table|json|csv", "table")
    .action(async (options) => {
      const config = loadConfig();
      await runValuationList(config, { ...options, output: parseOutputFormat(options.output) });
    });
  valuation
    .command("update")
    .description("按估值日期安全修改公司估值（默认预览；IMPV0002 按项目+日期覆盖式更新）")
    .requiredOption("--project-no <no>", "项目编号")
    .requiredOption("--valued-date <date>", "估值日期 yyyy-MM-dd（业务定位键，必须唯一命中一条记录）")
    .requiredOption("--from <amount>", "当前公司估值(万)，用于并发校验")
    .requiredOption("--to <amount>", "目标公司估值(万)")
    .requiredOption("--from-project-valuation <amount>", "当前项目估值(万)，用于双字段并发校验")
    .requiredOption("--project-valuation <amount>", "目标项目估值(万)，必须来自权威计算或用户明确输入；CLI 不猜公式")
    .option("--apply", "显式授权写入", false)
    .action(async (options) => {
      const config = loadConfig();
      await runValuationUpdate(config, {
        ...options,
        valuedDate: parseDate(options.valuedDate, "--valued-date"),
      });
    });
  valuation
    .command("add")
    .description("新增估值记录（IMPV0002 无 id=新增；默认预览）")
    .requiredOption("--project-no <no>", "项目编号")
    .requiredOption("--valued-date <date>", "估值日期 yyyy-MM-dd（该日期下不能已有记录）")
    .requiredOption("--valuation-method <code>", "估值方法编码：1=可比公司法 2=上市公司 3=新一轮融资 4=自定义估值 5=现金流折现")
    .requiredOption("--company-valuation <amount>", "公司估值(万)")
    .requiredOption("--project-valuation <amount>", "项目估值(万)，必须来自权威计算或用户明确输入；CLI 不猜公式")
    .option("--apply", "显式授权写入", false)
    .action(async (options) => {
      const config = loadConfig();
      await runValuationAdd(config, {
        ...options,
        valuedDate: parseDate(options.valuedDate, "--valued-date"),
      });
    });
  valuation
    .command("detail")
    .description("按 id 查看单条估值详情（IMPV0003 实测为只读详情接口，并非删除）")
    .requiredOption("--project-no <no>", "项目编号")
    .requiredOption("--valuation-id <id>", "估值记录 id（由 valuation list 查得）", (value) => parsePositiveInt(value, "--valuation-id", 1))
    .action(async (options) => {
      const config = loadConfig();
      await runValuationDetail(config, options);
    });
  valuation
    .command("delete")
    .description("按 id 删除估值记录（IMPV0004，不可逆；默认预览）")
    .requiredOption("--project-no <no>", "项目编号")
    .requiredOption("--valuation-id <id>", "估值记录 id（由 valuation list 查得）", (value) => parsePositiveInt(value, "--valuation-id", 1))
    .option("--expect-date <date>", "并发保护：预期该记录的估值日期 yyyy-MM-dd")
    .option("--apply", "显式授权删除", false)
    .action(async (options) => {
      const config = loadConfig();
      await runValuationDelete(config, {
        ...options,
        expectDate: options.expectDate ? parseDate(options.expectDate, "--expect-date") : undefined,
      });
    });

  const login = program.command("login").description("手机号验证码登录（operNo/token 登录后自动保存 cli/.env.local，已 gitignore）");
  login
    .command("send")
    .description("发送短信验证码")
    .requiredOption("--phone <number>", "11 位手机号")
    .action(async (options) => {
      const config = peekConfig();
      await runLoginSend(config, { phone: options.phone });
    });
  login
    .command("verify")
    .description("验证码登录，成功后 operNo 与 token 自动保存到 cli/.env.local")
    .requiredOption("--phone <number>", "11 位手机号")
    .requiredOption("--msg-code <code>", "短信验证码")
    .action(async (options) => {
      const config = peekConfig();
      await runLoginVerify(config, {
        phone: options.phone,
        msgCode: options.msgCode,
      });
    });
  login
    .command("status")
    .description("查看当前登录状态（不显示 token）")
    .option("--output <format>", "输出格式 text|json", "text")
    .action((options) => {
      if (options.output !== "text" && options.output !== "json") {
        throw new Error(`--output 仅支持 text|json，收到：${options.output}`);
      }
      runLoginStatus({ output: options.output });
    });
  login
    .command("clear")
    .description("清除已保存的登录凭据")
    .action(() => {
      runLoginClear();
    });

  program
    .command("config")
    .description("查看当前配置状态（不显示密钥）")
    .action(() => {
      const config = peekConfig();
      const masked = (value?: string) => (value ? `<已设置，长度 ${value.length}>` : "未设置");
      const lines = [
        `baseUrl:      ${config.baseUrl || DEFAULT_BASE_URL}`,
        `operatorId:   ${config.operatorId || "未设置"}`,
        `token:        ${masked(config.token)}`,
        `corpId:       ${config.corpId ?? "未设置"}`,
        `operNo:       ${config.operNo ?? "未设置"}`,
        `JSESSIONID:   ${config.jsessionId ? "<已设置>" : "未设置"}`,
      ];
      process.stdout.write(`${lines.join("\n")}\n`);
    });

  return program;
}

export async function main(argv: string[]): Promise<number> {
  const program = buildProgram();
  try {
    await program.parseAsync(argv, { from: "user" });
    return 0;
  } catch (error) {
    if (error instanceof Error) {
      process.stderr.write(`错误：${error.message}\n`);
      return 1;
    }
    process.stderr.write(`未知错误：${String(error)}\n`);
    return 1;
  }
}

const isDirectRun = process.argv[1]?.replace(/\\/g, "/").endsWith("main.ts") ?? false;
if (isDirectRun) {
  void main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
