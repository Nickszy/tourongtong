import { extractCashFlowList, pageInvestorCashFlow } from "../api/endpoints.js";
import type { Column, OutputFormat } from "../output.js";
import { printResult } from "../output.js";
import type { InvestConfig } from "../config.js";

const COLUMNS: Column[] = [
  { header: "交易日期", keys: ["dealDate"] },
  { header: "方向", keys: ["cashFlowFlag"] },
  { header: "金额", keys: ["dealAmt"] },
  { header: "币种", keys: ["currency"] },
  { header: "现金流类型", keys: ["cashFlowType"] },
  { header: "交易对手", keys: ["counterPartyFullName", "counterPartyShortName", "counterPartyId"] },
  { header: "主体账户", keys: ["entityAccountDetail", "entityAccountName"] },
  { header: "备注", keys: ["remark"] },
  { header: "更新时间", keys: ["updateTime"] },
];

export async function runCashFlowList(config: InvestConfig, options: {
  counterCashFlowType: string;
  counterPartyId: string;
  startDate: string;
  endDate: string;
  page: number;
  pageSize: number;
  dealDate?: string;
  counterPartyType?: string;
  accountType?: string;
  modelFlag: string;
  output: OutputFormat;
}): Promise<void> {
  const data = await pageInvestorCashFlow(config, {
    counterCashFlowType: options.counterCashFlowType,
    counterPartyId: options.counterPartyId,
    dealStartDate: options.startDate,
    dealEndDate: options.endDate,
    pageNo: options.page,
    pageSize: options.pageSize,
    dealDate: options.dealDate,
    counterPartyType: options.counterPartyType,
    accountType: options.accountType,
    modelFlag: options.modelFlag,
  });

  const records = extractCashFlowList(data);

  printResult({
    format: options.output,
    headers: COLUMNS.map((column) => column.header),
    columns: COLUMNS,
    records: records as unknown as Record<string, unknown>[],
    total: typeof data.total === "number" ? data.total : null,
    raw: data,
  });
}
