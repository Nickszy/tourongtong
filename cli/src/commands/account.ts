import type { LinkedOperationPlan, OperationPlanStep } from "../operation.js";
import { assertPlanExecutable } from "../operation.js";

/**
 * 账户契约占位模块。
 * 已知的接口名称不足以证明 owner/type/唯一键/状态/写入与复读语义，因此只生成待抓包计划，绝不发请求。
 */
export const ACCOUNT_CONTRACT_GAPS = [
  "listAccountInfo/getAccountListByType 的 URL、请求体、分页和响应 envelope",
  "owner id/type、稳定账户 id、账号/名称/银行/币种/状态字段",
  "账户唯一键与启用状态规则",
  "addAccountByType 必填字段、重复创建语义和按稳定 id 复读方式",
  "资金主体侧与对手方侧是否共用同一契约",
] as const;

export interface PendingAccountPlanOptions {
  ownerId: string;
  ownerType: string;
  accountType?: string;
  accountNo?: string;
  includeCashFlowStep?: boolean;
}

export function createPendingAccountPlan(options: PendingAccountPlanOptions): LinkedOperationPlan {
  const accountStep: OperationPlanStep = {
    id: "resolve-account",
    title: "匹配或创建账户",
    contractStatus: "pending-capture",
    evidence: [...ACCOUNT_CONTRACT_GAPS],
    reads: ["待确认：账户列表/类型查询接口"],
    changes: [{ field: "account", to: options.accountNo || "待匹配或创建", source: "待确认账户契约" }],
    preconditions: ["owner id/type 与账户类型已由权威来源确认", "唯一键、状态和重复创建语义已抓包"],
    concurrencySnapshot: { ownerId: options.ownerId, ownerType: options.ownerType, accountType: options.accountType ?? null },
    action: "待确认：addAccountByType 或复用已有账户",
    readBackAssertions: ["按稳定账户 id 唯一复读", "账户启用且 owner/type/账号/类型一致"],
  };
  const steps: OperationPlanStep[] = [accountStep];
  if (options.includeCashFlowStep) {
    steps.push({
      id: "add-cashflow",
      title: "使用已复读账户新增现金流",
      contractStatus: "verified",
      evidence: ["addInvestorCashFlow multipart 契约已确认"],
      reads: ["写前完整现金流 id 集合"],
      changes: [{ field: "cashflow", to: "新增记录", source: "用户确认的现金流预览" }],
      preconditions: ["上一步得到唯一、启用、兼容账户"],
      concurrencySnapshot: {},
      action: "addInvestorCashFlow",
      readBackAssertions: ["写前/写后 id 差集中唯一匹配完整业务身份"],
    });
  }
  return { mode: "dry-run", operation: "账户匹配/创建与现金流联动", steps };
}

export function runAccountContractStatus(options: PendingAccountPlanOptions): void {
  const plan = createPendingAccountPlan(options);
  process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  process.stdout.write("结果：未写入。账户读写契约待抓包，当前仅展示前置项，不会查询、创建或删除真实账户。\n");
}

export function rejectPendingAccountExecution(options: PendingAccountPlanOptions): never {
  const plan = { ...createPendingAccountPlan(options), mode: "apply" as const };
  assertPlanExecutable(plan);
  throw new Error("不可达：待抓包账户计划不得执行");
}
