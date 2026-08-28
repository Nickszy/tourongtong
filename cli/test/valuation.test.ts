import { describe, expect, it } from "vitest";
import {
  buildValuationSaveBody,
  createValuationUpdatePlan,
  findValuationByDate,
  formatValuationMethod,
  normalizeAmount,
  VALUATION_METHODS,
} from "../src/commands/valuation.js";
import { extractLoginToken } from "../src/api/endpoints.js";
import type { ValuationRecord } from "../src/api/types.js";

function makeRecord(overrides: Partial<ValuationRecord> = {}): ValuationRecord {
  return {
    id: 595,
    valuedDate: "2025-06-01",
    companyValuation: "25000.00",
    projectValuation: "2375.00",
    shareHoldingRatio: "10.00",
    valuationMethod: 3,
    currency: "1",
    fundingRound: "0",
    liquidityDiscount: 0,
    isLeadInstructor: 0,
    remark: "",
    projectNo: "<PROJECT_NO>",
    ...overrides,
  };
}

describe("formatValuationMethod", () => {
  it("把已知编码映射为中文", () => {
    expect(formatValuationMethod(1)).toBe("可比公司法");
    expect(formatValuationMethod(2)).toBe("上市公司");
    expect(formatValuationMethod(3)).toBe("新一轮融资");
    expect(formatValuationMethod(4)).toBe("自定义估值");
    expect(formatValuationMethod(5)).toBe("现金流折现");
  });

  it("字符串编码同样映射", () => {
    expect(formatValuationMethod("1")).toBe("可比公司法");
    expect(formatValuationMethod("5")).toBe("现金流折现");
  });

  it("空值与未知编码", () => {
    expect(formatValuationMethod(null)).toBe("");
    expect(formatValuationMethod(undefined)).toBe("");
    expect(formatValuationMethod("")).toBe("");
    expect(formatValuationMethod(99)).toBe("99");
  });

  it("字典覆盖 1-5 全部编码", () => {
    expect(Object.keys(VALUATION_METHODS).sort()).toEqual(["1", "2", "3", "4", "5"]);
  });
});

describe("normalizeAmount", () => {
  it("数值等价的字符串归一化一致", () => {
    expect(normalizeAmount("25000.00")).toBe(normalizeAmount("25000"));
    expect(normalizeAmount("25,000.0")).toBe(normalizeAmount("25000.00"));
    expect(normalizeAmount(26000)).toBe("26000");
  });

  it("空值与非法输入", () => {
    expect(normalizeAmount(null)).toBe("");
    expect(normalizeAmount(undefined)).toBe("");
    expect(normalizeAmount("")).toBe("");
    expect(normalizeAmount("abc")).toBe("abc");
  });
});

describe("findValuationByDate", () => {
  it("按估值日期唯一命中", () => {
    const record = findValuationByDate([makeRecord(), makeRecord({ id: 596, valuedDate: "2025-12-19" })], "P1", "2025-06-01");
    expect(record.id).toBe(595);
  });

  it("零命中拒绝", () => {
    expect(() => findValuationByDate([makeRecord()], "P1", "2020-01-01")).toThrow(/没有估值日期/);
  });

  it("多命中拒绝（IMPV0002 无法按主键定位）", () => {
    const dup = makeRecord({ id: 596 });
    expect(() => findValuationByDate([makeRecord(), dup], "P1", "2025-06-01")).toThrow(/匹配到 2 条记录/);
  });
});

describe("createValuationUpdatePlan", () => {
  it("构造 dry-run/apply 计划并归一化金额", () => {
    const dry = createValuationUpdatePlan(makeRecord(), "P1", "25000.00", "26000", false);
    expect(dry).toMatchObject({ mode: "dry-run", valuationId: 595, valuedDate: "2025-06-01", from: "25000", to: "26000" });
    const apply = createValuationUpdatePlan(makeRecord(), "P1", "25000", "26,000.00", true);
    expect(apply.mode).toBe("apply");
    expect(apply.to).toBe("26000");
  });

  it("--from 与当前值不符拒绝（并发保护）", () => {
    expect(() => createValuationUpdatePlan(makeRecord(), "P1", "24000", "26000", false)).toThrow(/并发校验失败/);
  });

  it("--to 非法金额或与当前相同拒绝", () => {
    expect(() => createValuationUpdatePlan(makeRecord(), "P1", "25000", "abc", false)).toThrow(/不是有效金额/);
    expect(() => createValuationUpdatePlan(makeRecord(), "P1", "25000", "25000.00", false)).toThrow(/数值相同/);
  });
});

describe("buildValuationSaveBody", () => {
  it("只替换公司估值，其余取当前值；缺关键字段拒绝", () => {
    const body = buildValuationSaveBody(makeRecord(), "26000.00");
    expect(body.companyValuation).toBe("26000.00");
    expect(body.valuedDate).toBe("2025-06-01");
    expect(body.projectNo).toBe("<PROJECT_NO>");
    expect(body.valuationMethod).toBe("3");
    expect(() => buildValuationSaveBody(makeRecord({ valuedDate: null }), "26000")).toThrow(/缺少/);
    expect(() => buildValuationSaveBody(makeRecord({ projectNo: null }), "26000")).toThrow(/缺少/);
  });
});

describe("extractLoginToken", () => {
  const JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0aW1lIjoxNzg3ODIzMDEwNDcwLCJvcGVyTm8iOiJ0ZXN0In0.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

  it("从顶层或嵌套 data 提取 JWT token", () => {
    expect(extractLoginToken({ token: JWT, operNo: "zhuanban6" }).token).toBe(JWT);
    expect(extractLoginToken({ data: { token: JWT } }).token).toBe(JWT);
    expect(extractLoginToken({ sysRspHead: { code: "00000000000" }, bodyBusi: { token: JWT } }).token).toBe(JWT);
  });

  it("非 JWT 或缺失 token 拒绝", () => {
    expect(() => extractLoginToken({ token: "not-a-jwt" })).toThrow(/未找到 token/);
    expect(() => extractLoginToken({})).toThrow(/未找到 token/);
  });
});
