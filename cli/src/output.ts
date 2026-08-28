export type OutputFormat = "table" | "json" | "csv";

export function parseOutputFormat(value: string): OutputFormat {
  const normalized = value.trim().toLowerCase();
  if (normalized === "table" || normalized === "json" || normalized === "csv") return normalized;
  throw new Error(`无效的 --output 值：${value}（可选 table | json | csv）`);
}

export interface Column {
  header: string;
  /** 从记录中取值：先按候选键名查找，支持嵌套路径 a.b.c。 */
  keys: string[];
}

function getByPath(record: Record<string, unknown>, path: string): unknown {
  let current: unknown = record;
  for (const segment of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function stringify(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function toRows(records: Record<string, unknown>[], columns: Column[]): string[][] {
  return records.map((record) =>
    columns.map((column) => {
      for (const key of column.keys) {
        const value = getByPath(record, key);
        if (value !== undefined && value !== null && value !== "") return stringify(value);
      }
      return "";
    }),
  );
}

/** 中文表头按显示宽度计算（CJK 记 2 列），对齐更稳定。 */
function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    width += /[　-鿿＀-￯]/.test(char) ? 2 : 1;
  }
  return width;
}

function pad(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - displayWidth(text)));
}

export function renderTable(headers: string[], rows: string[][]): string {
  const all = [headers, ...rows];
  const widths = headers.map((_, index) => Math.max(...all.map((line) => displayWidth(line[index] ?? ""))));

  const lines = all.map((line, lineIndex) =>
    line.map((cell, index) => pad(cell ?? "", widths[index] ?? 0)).join("  ").trimEnd(),
  );

  const separator = widths.map((width) => "-".repeat(width)).join("  ");
  lines.splice(1, 0, separator);
  return lines.join("\n");
}

function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function renderCsv(headers: string[], rows: string[][]): string {
  const lines = [headers.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))];
  return lines.join("\n");
}

export function printResult(options: {
  format: OutputFormat;
  headers: string[];
  columns: Column[];
  records: Record<string, unknown>[];
  total?: number | null;
  raw?: unknown;
}): void {
  const { format, headers, columns, records, total, raw } = options;
  if (format === "json") {
    process.stdout.write(`${JSON.stringify(raw ?? { records, total }, null, 2)}\n`);
    return;
  }
  const rows = toRows(records, columns);
  if (format === "csv") {
    process.stdout.write(`${renderCsv(headers, rows)}\n`);
    return;
  }
  process.stdout.write(`${renderTable(headers, rows)}\n`);
  if (total !== undefined && total !== null) {
    process.stdout.write(`\n共 ${total} 条，返回 ${records.length} 条\n`);
  } else {
    process.stdout.write(`\n返回 ${records.length} 条\n`);
  }
}
