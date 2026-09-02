import { describe, expect, it } from "vitest";
import {
  buildValuationSaveBody,
  createValuationAddPlan,
  createValuationUpdatePlan,
  findValuationByDate,
  formatValuationMethod,
  normalizeAmount,
  VALUATION_METHODS,
} from "../src/commands/valuation.js";
import {
  buildCashFlowWriteBody,
  createCashFlowAddPlan,
  createCashFlowDeletePlan,
  createCashFlowUpdatePlan,
  findCashFlowById,
  runCashFlowAdd,
} from "../src/commands/cashflow.js";
import { buildProjectCreatePayload, createProjectCreatePlan, runProjectCreate } from "../src/commands/project.js";
import { createPendingAccountPlan, rejectPendingAccountExecution } from "../src/commands/account.js";
import { extractLoginToken } from "../src/api/endpoints.js";
import { buildMultipartBody } from "../src/api/client.js";
import type { CashFlowDetail, ValuationRecord } from "../src/api/types.js";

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
    projectNo: "20251126134036035",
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
    const dry = createValuationUpdatePlan(makeRecord(), "P1", "25000.00", "26000", "2375", "2470", false);
    expect(dry).toMatchObject({
      mode: "dry-run",
      valuationId: 595,
      valuedDate: "2025-06-01",
      companyValuationFrom: "25000",
      companyValuationTo: "26000",
      projectValuationFrom: "2375",
      projectValuationTo: "2470",
    });
    const apply = createValuationUpdatePlan(makeRecord(), "P1", "25000", "26,000.00", "2375.00", "2,470.00", true);
    expect(apply.mode).toBe("apply");
    expect(apply.companyValuationTo).toBe("26000");
    expect(apply.projectValuationTo).toBe("2470");
  });

  it("公司或项目估值并发不符、目标非法或同值时拒绝", () => {
    expect(() => createValuationUpdatePlan(makeRecord(), "P1", "24000", "26000", "2375", "2470", false)).toThrow(/公司估值并发校验失败/);
    expect(() => createValuationUpdatePlan(makeRecord(), "P1", "25000", "26000", "2300", "2470", false)).toThrow(/项目估值并发校验失败/);
    expect(() => createValuationUpdatePlan(makeRecord(), "P1", "25000", "abc", "2375", "2470", false)).toThrow(/不是有效金额/);
    expect(() => createValuationUpdatePlan(makeRecord(), "P1", "25000", "25000.00", "2375", "2375", false)).toThrow(/数值相同/);
    expect(() => createValuationUpdatePlan(makeRecord(), "P1", "25000", "26000", "2375", undefined, false)).toThrow(/--project-valuation/);
  });
});

describe("buildValuationSaveBody", () => {
  it("只替换公司估值，其余取当前值；缺关键字段拒绝", () => {
    const body = buildValuationSaveBody(makeRecord(), "26000.00", "2470.00");
    expect(body.companyValuation).toBe("26000.00");
    expect(body.projectValuation).toBe("2470.00");
    expect(body.valuedDate).toBe("2025-06-01");
    expect(body.projectNo).toBe("20251126134036035");
    expect(body.valuationMethod).toBe("3");
    expect(() => buildValuationSaveBody(makeRecord({ valuedDate: null }), "26000", "2470")).toThrow(/缺少/);
    expect(() => buildValuationSaveBody(makeRecord({ projectNo: null }), "26000", "2470")).toThrow(/缺少/);
    expect(() => buildValuationSaveBody(makeRecord({ liquidityDiscount: null }), "26000", "2470")).toThrow(/liquidityDiscount/);
  });
});

describe("extractLoginToken", () => {
  const JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0aW1lIjoxNzg3ODIzMDEwNDcwLCJvcGVyTm8iOiJ0ZXN0In0.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

  it("从顶层或嵌套 data 提取 JWT token", () => {
    expect(extractLoginToken({ token: JWT, operNo: "zhuanban6" }).token).toBe(JWT);
    expect(extractLoginToken({ data: { token: JWT } }).token).toBe(JWT);
    expect(extractLoginToken({ sysRspHead: { code: "00000000000" }, bodyBusi: { token: JWT } }).token).toBe(JWT);
  });

  it("operNo 从 bodyBusi 提取（生产登录响应契约）", () => {
    const result = extractLoginToken({
      sysRspHead: { code: "00000000000" },
      bodyBusi: { token: JWT, operNo: "zhuanban6", alias: "专班", userRole: "1", opInfoKey: "MCMC_LOGINzhuanban6" },
    });
    expect(result.operNo).toBe("zhuanban6");
    expect(result.alias).toBe("专班");
    expect(result.opInfoKey).toBe("MCMC_LOGINzhuanban6");
  });

  it("非 JWT 或缺失 token 拒绝", () => {
    expect(() => extractLoginToken({ token: "not-a-jwt" })).toThrow(/未找到 token/);
    expect(() => extractLoginToken({})).toThrow(/未找到 token/);
  });
});

describe("createValuationAddPlan", () => {
  it("日期可用时构造 dry-run/apply 计划并归一化金额", () => {
    const dry = createValuationAddPlan([makeRecord()], "P1", "2026-03-01", "5", "12345.00", "11728", false);
    expect(dry).toMatchObject({ mode: "dry-run", valuedDate: "2026-03-01", valuationMethod: "5", companyValuation: "12345", projectValuation: "11728" });
    const apply = createValuationAddPlan([], "P1", "2026-03-01", "1", "12,345", "11,728.00", true);
    expect(apply.mode).toBe("apply");
    expect(apply.companyValuation).toBe("12345");
    expect(apply.projectValuation).toBe("11728");
  });

  it("同日期已有记录拒绝新增", () => {
    expect(() => createValuationAddPlan([makeRecord()], "P1", "2025-06-01", "5", "100", "95", false)).toThrow(/不能新增/);
  });

  it("非法日期或估值方法编码拒绝", () => {
    expect(() => createValuationAddPlan([], "P1", "20260301", "5", "100", "95", false)).toThrow(/yyyy-MM-dd/);
    expect(() => createValuationAddPlan([], "P1", "2026-03-01", "9", "100", "95", false)).toThrow(/估值方法编码非法/);
    expect(() => createValuationAddPlan([], "P1", "2026-03-01", "abc", "100", "95", false)).toThrow(/估值方法编码非法/);
  });

  it("非法金额拒绝", () => {
    expect(() => createValuationAddPlan([], "P1", "2026-03-01", "5", "abc", "95", false)).toThrow(/不是有效金额/);
    expect(() => createValuationAddPlan([], "P1", "2026-03-01", "5", "100", undefined, false)).toThrow(/--project-valuation/);
  });
});

describe("createCashFlowAddPlan", () => {
  const base = {
    counterPartyId: "P1",
    counterPartyFullName: "某公司",
    dealDate: "2026-08-12",
    dealAmt: "100",
    counterCashFlowType: "18",
    entityId: "F1",
    entityFullName: "某基金",
    entityAccountNo: "111",
    counterPartyAccountNo: "222",
    accountType: "2",
    remark: "",
  };

  it("合法输入构造 dry-run/apply 计划并归一化金额", () => {
    const dry = createCashFlowAddPlan({ ...base, apply: false });
    expect(dry).toMatchObject({ mode: "dry-run", dealAmt: "100", counterCashFlowType: "18" });
    const apply = createCashFlowAddPlan({ ...base, dealAmt: "1,200.50", apply: true });
    expect(apply.mode).toBe("apply");
    expect(apply.dealAmt).toBe("1200.5");
  });

  it("缺失必填字段或非法日期/金额拒绝", () => {
    expect(() => createCashFlowAddPlan({ ...base, entityId: "", apply: false })).toThrow(/--entity-id/);
    expect(() => createCashFlowAddPlan({ ...base, dealDate: "20260812", apply: false })).toThrow(/yyyy-MM-dd/);
    expect(() => createCashFlowAddPlan({ ...base, dealAmt: "abc", apply: false })).toThrow(/不是有效金额/);
    expect(() => createCashFlowAddPlan({ ...base, counterCashFlowType: "", apply: false })).toThrow(/现金流类型/);
  });
});

describe("createCashFlowUpdatePlan", () => {
  const record: CashFlowDetail = {
    id: 90321,
    dealDate: "2026-08-12",
    dealAmt: 200,
    counterCashFlowType: "18",
    entityId: "F1",
    entityFullName: "某基金",
    entityAccountNo: "111",
    counterPartyAccountNo: "222",
    entityAccountType: "2",
  };

  it("金额并发校验通过时构造计划", () => {
    const plan = createCashFlowUpdatePlan(record, "P1", "200", "300", false);
    expect(plan).toMatchObject({ mode: "dry-run", cashFlowId: 90321, from: "200", to: "300", dealDate: "2026-08-12" });
  });

  it("并发不符、同值、非法金额拒绝", () => {
    expect(() => createCashFlowUpdatePlan(record, "P1", "100", "300", false)).toThrow(/并发校验失败/);
    expect(() => createCashFlowUpdatePlan(record, "P1", "200", "200", false)).toThrow(/数值相同/);
    expect(() => createCashFlowUpdatePlan(record, "P1", "200", "abc", false)).toThrow(/不是有效金额/);
  });
});

describe("buildCashFlowWriteBody", () => {
  it("新增：id 为空串，cashFlowType 与 counterCashFlowType 同值", () => {
    const body = buildCashFlowWriteBody(null, {
      counterPartyId: "P1",
      counterPartyFullName: "某公司",
      dealDate: "2026-08-12",
      dealAmt: "100",
      counterCashFlowType: "18",
      entityId: "F1",
      entityFullName: "某基金",
      entityAccountNo: "111",
      counterPartyAccountNo: "222",
      accountType: "2",
      remark: "",
    }, "");
    expect(body.id).toBe("");
    expect(body.cashFlowType).toBe("18");
    expect(body.entityType).toBe("7");
    expect(body.prohibitedValue).toBe(1);
    expect(body.transactionAmount).toBe("100");
  });

  it("修改：保留记录主键并剔除服务端只读字段（cashFlowType 键不传）", () => {
    const record: CashFlowDetail = {
      id: 90321,
      dealDate: "2026-08-12",
      dealAmt: 200,
      currency: "CNY",
      cashFlowType: "18",
      counterCashFlowType: "18",
      entityAccountType: "2",
      updateTime: "2026-08-28",
    };
    const body = buildCashFlowWriteBody(record, {
      counterPartyId: "P1",
      counterPartyFullName: "某公司",
      dealDate: "2026-08-12",
      dealAmt: "300",
      counterCashFlowType: "18",
      entityId: "F1",
      entityFullName: "某基金",
      entityAccountNo: "111",
      counterPartyAccountNo: "222",
      accountType: "2",
      remark: "",
    }, 90321) as unknown as Record<string, unknown>;
    expect(body.id).toBe(90321);
    expect(body.dealAmt).toBe("300");
    expect("cashFlowType" in body && body.cashFlowType === undefined).toBe(true);
    expect(body.currency).toBeUndefined();
  });
});

describe("findCashFlowById", () => {
  const records: CashFlowDetail[] = [
    { id: 90321, dealAmt: 200 },
    { id: 90322, dealAmt: 100 },
  ];

  it("按 id 唯一命中", () => {
    expect(findCashFlowById(records, "P1", 90322)?.id).toBe(90322);
  });

  it("零命中与多命中拒绝", () => {
    expect(() => findCashFlowById(records, "P1", 99999)).toThrow(/没有 id=99999/);
    expect(() => findCashFlowById([...records, { id: 90321 }], "P1", 90321)).toThrow(/匹配到 2 条/);
  });
});

describe("createCashFlowDeletePlan", () => {
  const record: CashFlowDetail = { id: 90322, dealDate: "2026-08-28", dealAmt: 300 };

  it("构造 dry-run/apply 计划并快照日期金额", () => {
    const dry = createCashFlowDeletePlan(record, "P1", false);
    expect(dry).toMatchObject({ mode: "dry-run", counterPartyId: "P1", cashFlowId: 90322, dealDate: "2026-08-28", dealAmt: "300" });
    const apply = createCashFlowDeletePlan(record, "P1", true);
    expect(apply.mode).toBe("apply");
  });

  it("缺 id 或空值字段仍可构造（快照为空串）", () => {
    const noAmt = createCashFlowDeletePlan({ id: 90322, dealDate: null, dealAmt: null }, "P1", false);
    expect(noAmt.dealDate).toBe("");
    expect(noAmt.dealAmt).toBe("");
  });

  it("缺 id 拒绝删除", () => {
    expect(() => createCashFlowDeletePlan({ id: undefined, dealDate: "2026-08-28", dealAmt: 100 }, "P1", true)).toThrow(/缺少 id/);
  });
});

describe("createProjectCreatePlan / buildProjectCreatePayload", () => {
  const base = {
    projectName: "九安医疗",
    companyFullName: "天津九安医疗电子股份有限公司",
    companyNo: "202608281155395574",
    companySection: "2",
    establishDate: "1995-08-22",
    registeredCapital: "46491.984",
    place: ["12", "1201", "120104"],
    projectCharge: '["T200000000","T2O7384484755951329280","adminYSHJ"]',
  };

  it("合法输入构造 dry-run/apply 计划", () => {
    const dry = createProjectCreatePlan({ ...base, apply: false });
    expect(dry).toMatchObject({ mode: "dry-run", projectName: "九安医疗", companySection: "2" });
    const apply = createProjectCreatePlan({ ...base, apply: true });
    expect(apply.mode).toBe("apply");
    expect(apply.registeredCapital).toBe("46491.984");
  });

  it("非法输入拒绝（日期/金额/板块/编码级次/负责人）", () => {
    expect(() => createProjectCreatePlan({ ...base, companyNo: "", apply: false })).toThrow(/--company-no/);
    expect(() => createProjectCreatePlan({ ...base, establishDate: "19950822", apply: false })).toThrow(/yyyy-MM-dd/);
    expect(() => createProjectCreatePlan({ ...base, registeredCapital: "abc", apply: false })).toThrow(/不是有效金额/);
    expect(() => createProjectCreatePlan({ ...base, companySection: "abc", apply: false })).toThrow(/板块/);
    expect(() => createProjectCreatePlan({ ...base, place: ["12"], apply: false })).toThrow(/三级编码/);
    expect(() => createProjectCreatePlan({ ...base, projectCharge: "", apply: false })).toThrow(/--project-charge/);
  });

  it("buildProjectCreatePayload 项目简称两键同值且三级地区三键一致", () => {
    const plan = createProjectCreatePlan({ ...base, apply: true });
    const { formJson } = buildProjectCreatePayload(plan);
    expect(formJson["investmanage_common.im_project_base_info_a1.project_name"]).toBe("九安医疗");
    expect(formJson["investmanage_common.im_sub_project_info_a1.sub_project_name"]).toBe("九安医疗");
    expect(formJson["investmanage_common.im_invest_subject_matter_a1.company_place"]).toEqual(["12", "1201", "120104"]);
    expect(formJson["investmanage_common.im_project_base_info_a1.project_charge_no"]).toEqual([["T200000000", "T2O7384484755951329280", "adminYSHJ"]]);
    expect(formJson["investmanage_common.im_project_base_info_a1.industry_category"]).toEqual([]);
  });

  it("负责人非法 JSON 拒绝", () => {
    const plan = createProjectCreatePlan({ ...base, projectCharge: "not-json", apply: true });
    expect(() => buildProjectCreatePayload(plan)).toThrow(/JSON/);
  });
});

describe("cashflow account prerequisite", () => {
  it("缺账户时预览双步骤且不发请求；apply 失败关闭", async () => {
    const config = { baseUrl: "https://ims.example.test", operatorId: "tester", token: "token" };
    const options = {
      counterPartyId: "P1",
      counterPartyFullName: "某公司",
      dealDate: "2026-08-12",
      dealAmt: "100",
      counterCashFlowType: "18",
      entityId: "F1",
      entityFullName: "某基金",
      accountType: "2",
      remark: "",
    };
    await expect(runCashFlowAdd(config, options)).resolves.toBeUndefined();
    await expect(runCashFlowAdd(config, { ...options, apply: true })).rejects.toThrow(/账户.*契约/);
  });
});

describe("pending account plan", () => {
  it("零账户场景一次展示账户→现金流两步骤且正式执行失败关闭", () => {
    const plan = createPendingAccountPlan({ ownerId: "F1", ownerType: "7", accountType: "2", includeCashFlowStep: true });
    expect(plan.steps.map((step) => step.id)).toEqual(["resolve-account", "add-cashflow"]);
    expect(plan.steps[0]?.contractStatus).toBe("pending-capture");
    expect(() => rejectPendingAccountExecution({ ownerId: "F1", ownerType: "7", includeCashFlowStep: true })).toThrow(/待抓包前置项/);
  });
});

describe("project create contract gate", () => {
  it("预览零写入；正式执行在企业选择器契约补齐前失败关闭", async () => {
    const config = { baseUrl: "https://ims.example.test", operatorId: "tester", token: "token" };
    const options = {
      projectName: "测试项目",
      companyFullName: "测试企业有限公司",
      companyNo: "C100",
      companySection: "0",
      establishDate: "2020-01-01",
      registeredCapital: "100",
      place: "33,3301,330106",
      projectCharge: '["U1","O1","tester"]',
    };
    await expect(runProjectCreate(config, options)).resolves.toBeUndefined();
    await expect(runProjectCreate(config, { ...options, apply: true })).rejects.toThrow(/企业主数据选择器/);
  });
});

describe("buildMultipartBody", () => {
  it("按浏览器契约序列化 multipart（\r\n 分隔 + 结束边界）", () => {
    const body = buildMultipartBody([
      { name: "imsCashFlowDetails", value: '{"id":""}' },
      { name: "modelFlag", value: "2" },
    ], "BOUNDARY");
    expect(body).toBe(
      "--BOUNDARY\r\nContent-Disposition: form-data; name=\"imsCashFlowDetails\"\r\n\r\n{\"id\":\"\"}\r\n"
      + "--BOUNDARY\r\nContent-Disposition: form-data; name=\"modelFlag\"\r\n\r\n2\r\n"
      + "--BOUNDARY--\r\n",
    );
  });
});
