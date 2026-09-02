/**
 * 跨对象写操作的统一计划/结果语义。
 * 只有 contractStatus="verified" 的步骤才能执行；待抓包步骤只允许进入预览。
 */
export type ContractStatus = "verified" | "pending-capture";
export type OperationOutcome = "not-written" | "partially-written" | "indeterminate" | "completed";

export interface OperationPlanStep {
  id: string;
  title: string;
  contractStatus: ContractStatus;
  evidence: string[];
  reads: string[];
  changes: Array<{ field: string; from?: unknown; to?: unknown; source: string }>;
  preconditions: string[];
  concurrencySnapshot: Record<string, unknown>;
  action: string;
  readBackAssertions: string[];
}

export interface LinkedOperationPlan {
  mode: "dry-run" | "apply";
  operation: string;
  steps: OperationPlanStep[];
}

export interface OperationResult {
  outcome: OperationOutcome;
  completedSteps: string[];
  failedStep?: string;
  message: string;
  knownResourceIds?: Record<string, string | number>;
}

export function assertPlanExecutable(plan: LinkedOperationPlan): void {
  const pending = plan.steps.filter((step) => step.contractStatus !== "verified");
  if (pending.length > 0) {
    throw new Error(
      `执行计划包含待抓包前置项，正式执行已失败关闭：${pending.map((step) => `${step.title}（${step.evidence.join("；") || "缺少契约证据"}）`).join("、")}`,
    );
  }
}

export function formatOutcome(result: OperationResult): string {
  const labels: Record<OperationOutcome, string> = {
    "not-written": "未写入",
    "partially-written": "部分写入",
    indeterminate: "结果不确定",
    completed: "已完成",
  };
  return `${labels[result.outcome]}：${result.message}`;
}
