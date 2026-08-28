import { fetchFormModel, parseFormModel } from "../api/endpoints.js";
import type { Column, OutputFormat } from "../output.js";
import { printResult } from "../output.js";
import type { InvestConfig } from "../config.js";

const COLUMNS: Column[] = [
  { header: "字段名称", keys: ["__config__.label", "label"] },
  { header: "字段标识", keys: ["__vModel__", "vModel"] },
  { header: "组件", keys: ["tag"] },
  { header: "组件类型", keys: ["compTypeLabel"] },
  { header: "必填", keys: ["__config__.required", "required"] },
  { header: "布局跨度", keys: ["__config__.span", "span"] },
  { header: "上传类型", keys: ["uploadType"] },
];

function normalizeRequired(records: Record<string, unknown>[]): Record<string, unknown>[] {
  return records.map((record) => ({ ...record }));
}

export async function runFormSchema(config: InvestConfig, options: {
  flowType: string;
  stepFlag?: string;
  flowNode?: string;
}): Promise<void> {
  const data = await fetchFormModel(config, {
    flowType: options.flowType,
    stepFlag: options.stepFlag,
    flowNode: options.flowNode,
  });
  const parsed = parseFormModel(data);

  const output = {
    formId: parsed.formId,
    formName: parsed.formName,
    conf: parsed.conf,
    ...(parsed.confParseError ? { confParseError: parsed.confParseError } : {}),
    fieldCount: parsed.fields.length,
    fieldParseErrors: parsed.fieldParseErrors,
  };
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

export async function runFormFields(config: InvestConfig, options: {
  flowType: string;
  stepFlag?: string;
  flowNode?: string;
  output: OutputFormat;
}): Promise<void> {
  const data = await fetchFormModel(config, {
    flowType: options.flowType,
    stepFlag: options.stepFlag,
    flowNode: options.flowNode,
  });
  const parsed = parseFormModel(data);

  printResult({
    format: options.output,
    headers: COLUMNS.map((column) => column.header),
    columns: COLUMNS,
    records: normalizeRequired(parsed.fields as unknown as Record<string, unknown>[]),
    raw: parsed,
  });

  if (parsed.fieldParseErrors.length > 0 && options.output === "table") {
    process.stdout.write(`警告：${parsed.fieldParseErrors.length} 个字段 JSON 解析失败，详见 --output json。\n`);
  }
}
