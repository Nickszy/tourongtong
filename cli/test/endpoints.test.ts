import { afterEach, describe, expect, it, vi } from "vitest";
import { extractCashFlowList, extractProjectList, extractValuationList, loginWithMsgCode, parseFormModel, sendLoginMsgCode } from "../src/api/endpoints.js";
import { createProjectRenamePlan, createProjectRenameSnapshot, createProjectRenameSnapshotFromDetail, runProjectRename } from "../src/commands/project.js";
import type { InvestConfig } from "../src/config.js";

describe("extractProjectList", () => {
  it("识别真实响应的 data.dataList 字段", () => {
    const data = { data: { total: 1, dataList: [{ projectNo: "1" }] } };
    expect(extractProjectList(data)).toHaveLength(1);
  });

  it("识别 records 字段", () => {
    const data = { records: [{ projectNo: "1" }] };
    expect(extractProjectList(data)).toHaveLength(1);
  });

  it("识别 list/rows/data 等候选字段", () => {
    expect(extractProjectList({ list: [{ a: 1 }] })).toHaveLength(1);
    expect(extractProjectList({ rows: [{ a: 1 }] })).toHaveLength(1);
    expect(extractProjectList({ data: [{ a: 1 }] })).toHaveLength(1);
  });

  it("无匹配时返回空数组", () => {
    expect(extractProjectList({ total: 0 })).toEqual([]);
  });
});

describe("project rename safety", () => {
  const record = {
    projectNo: "20260715210543629",
    projectName: "杭州日报",
    companyName: "杭州日报报业集团（杭州日报社）",
    industryName: "智能硬件",
  };
  const config: InvestConfig = {
    baseUrl: "https://ims.example.com:9110",
    operatorId: "tester",
    token: "test-token",
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("按项目编号精确定位并只生成项目名差异", () => {
    const snapshot = createProjectRenameSnapshot([record], record.projectNo);
    const plan = createProjectRenamePlan(snapshot, "杭州日报", "杭州晚报", false);
    expect(plan.mode).toBe("dry-run");
    expect(plan.changes).toEqual([
      { field: "projectName", from: "杭州日报", to: "杭州晚报" },
    ]);
    expect(JSON.stringify(plan)).not.toContain("company_name");
    expect(plan.companyName).toBe("杭州日报报业集团（杭州日报社）");
  });

  it("旧名称变化、缺少名称或多条匹配时 fail closed", () => {
    const snapshot = createProjectRenameSnapshot([record], record.projectNo);
    expect(() => createProjectRenamePlan(snapshot, "旧名称", "杭州晚报", false)).toThrow(/旧名称校验失败/);
    expect(() => createProjectRenameSnapshot([{ projectNo: record.projectNo }], record.projectNo)).toThrow(/缺少项目名称/);
    expect(() => createProjectRenameSnapshot([record, { ...record }], record.projectNo)).toThrow(/匹配到 2 条/);
  });

  it("拒绝空名称和相同名称", () => {
    const snapshot = createProjectRenameSnapshot([record], record.projectNo);
    expect(() => createProjectRenamePlan(snapshot, "杭州日报", " ", false)).toThrow(/--to 不能为空/);
    expect(() => createProjectRenamePlan(snapshot, "杭州日报", "杭州日报", false)).toThrow(/无需修改/);
  });

  it("从精确详情响应构造快照并校验项目编号", () => {
    const snapshot = createProjectRenameSnapshotFromDetail({
      success: true,
      imSubProjectInfo: {
        projectNo: record.projectNo,
        subProjectName: record.projectName,
        projectFullName: record.companyName,
      },
    }, record.projectNo);
    expect(snapshot.projectName).toBe("杭州日报");
    expect(snapshot.companyName).toBe("杭州日报报业集团（杭州日报社）");
    expect(() => createProjectRenameSnapshotFromDetail({
      success: true,
      imSubProjectInfo: { projectNo: "other", subProjectName: record.projectName },
    }, record.projectNo)).toThrow(/项目编号不一致/);
  });

  it("dry-run 只发送一次精确详情读取请求", async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body["projectNo"]).toBe(record.projectNo);
      return new Response(JSON.stringify({
        code: 200,
        data: {
          success: true,
          code: "200",
          imSubProjectInfo: {
            projectNo: record.projectNo,
            subProjectName: record.projectName,
            projectFullName: record.companyName,
          },
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const output = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await runProjectRename(config, {
      projectNo: record.projectNo,
      from: "杭州日报",
      to: "杭州晚报",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/investManager/getSubProjectInfo");
    expect(output.mock.calls.flat().join("")).toContain("仅预览，未发送写请求");
  });

  it("--apply 原样回传完整 formJson，只修改名称双字段并写后复读", async () => {
    const originalFormJson = {
      "investmanage_common.im_project_base_info_a1.project_name": record.projectName,
      "investmanage_common.im_sub_project_info_a1.sub_project_name": record.projectName,
      "investmanage_common.im_project_base_info_a1.project_member": [["team", "member"]],
      fileUploadGroup: { "0-5": [{ attachId: "attachment-1", fileName: "keep.docx" }] },
    };
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (url.includes("/investManager/getSubProjectInfo")) {
        return new Response(JSON.stringify({
          code: 200,
          data: {
            success: true,
            code: "200",
            imSubProjectInfo: {
              projectNo: record.projectNo,
              subProjectName: record.projectName,
              projectFullName: record.companyName,
            },
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/online/form/workflow/model/form")) {
        expect(body).toMatchObject({
          stepFlag: "direct-project-detail",
          flowType: "11",
          projectNo: record.projectNo,
          flowNode: record.projectNo,
        });
        const isVerificationRead = fetchMock.mock.calls.filter(([callUrl]) => String(callUrl).includes("/online/form/workflow/model/form")).length > 1;
        return new Response(JSON.stringify({
          code: 200,
          data: {
            success: true,
            code: "200",
            formJsonData: isVerificationRead
              ? {
                ...originalFormJson,
                "investmanage_common.im_project_base_info_a1.project_name": "杭州晚报",
                "investmanage_common.im_sub_project_info_a1.sub_project_name": "杭州晚报",
              }
              : originalFormJson,
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/online/form/workflow/model/saveData")) {
        expect(body).toMatchObject({
          stepFlag: "direct-project-detail",
          flowType: "11",
          projectNo: record.projectNo,
          flowNode: record.projectNo,
        });
        expect(body.formJson).toEqual({
          ...originalFormJson,
          "investmanage_common.im_project_base_info_a1.project_name": "杭州晚报",
          "investmanage_common.im_sub_project_info_a1.sub_project_name": "杭州晚报",
        });
        return new Response(JSON.stringify({ code: 200, data: { success: true, code: "200" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const output = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await runProjectRename(config, {
      projectNo: record.projectNo,
      from: "杭州日报",
      to: "杭州晚报",
      apply: true,
    });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(output.mock.calls.flat().join("")).toContain("改名成功");
  });
});

describe("parseFormModel", () => {
  const field = {
    __vModel__: "field1",
    tag: "el-input",
    __config__: { label: "项目简称", required: true, span: 12 },
  };

  it("解析 conf 与 fields 字符串数组", () => {
    const parsed = parseFormModel({
      bpmFormData: {
        id: 13712,
        name: "直投项目储备表单",
        conf: '{"formRef":"elForm","span":24}',
        fields: [JSON.stringify(field)],
      },
    });
    expect(parsed.formId).toBe(13712);
    expect(parsed.conf).toEqual({ formRef: "elForm", span: 24 });
    expect(parsed.fields[0]?.__config__?.label).toBe("项目简称");
    expect(parsed.fieldParseErrors).toHaveLength(0);
  });

  it("非法 JSON 记录错误但不中断", () => {
    const parsed = parseFormModel({
      bpmFormData: { conf: "{bad", fields: ["{not-json"] },
    });
    expect(parsed.confParseError).toBeTruthy();
    expect(parsed.fieldParseErrors).toHaveLength(1);
    expect(parsed.fields).toHaveLength(0);
  });

  it("bpmFormData 缺失时安全返回", () => {
    const parsed = parseFormModel({});
    expect(parsed.fields).toEqual([]);
    expect(parsed.formName).toBeUndefined();
  });
});

describe("extractCashFlowList / extractValuationList", () => {
  it("现金流按 imsCashFlowDetailsList 提取", () => {
    expect(extractCashFlowList({ imsCashFlowDetailsList: [{ id: 6188 }] })).toHaveLength(1);
    expect(extractCashFlowList({})).toEqual([]);
  });

  it("估值按 data 数组提取", () => {
    expect(extractValuationList({ data: [{ id: 370 }] })).toHaveLength(1);
    expect(extractValuationList({ data: null })).toEqual([]);
  });
});

describe("匿名登录请求契约（生产登录页 /gate/web/）", () => {
  const anonConfig: InvestConfig = {
    baseUrl: "https://ims.example.com:9110",
    operatorId: "",
    token: "",
  };
  const JWT = `eyJ${"h".repeat(12)}.${"p".repeat(12)}.${"s".repeat(12)}`;

  function gateCapture(status: { body: unknown; status?: number }) {
    let capturedInit: RequestInit | undefined;
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedInit = init;
      return new Response(JSON.stringify(status.body), {
        status: status.status ?? 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;
    return { fetchImpl, getInit: () => capturedInit };
  }

  it("getMsgCode 只提交 phone，且不携带任何会话 Cookie", async () => {
    const { fetchImpl, getInit } = gateCapture({ body: { sysRspHead: { code: "00000000000" } } });
    await sendLoginMsgCode(anonConfig, "13800001111", { fetchImpl });
    const headers = getInit()?.headers as Record<string, string>;
    expect(headers["Cookie"]).toBeUndefined();
    expect(headers["Referer"]).toContain("/gate/web/");
    expect(JSON.parse(String(getInit()?.body))).toEqual({ phone: "13800001111" });
  });

  it("login 提交 phone+msgCode+loginType=01，operNo/token 从 bodyBusi 提取", async () => {
    const { fetchImpl, getInit } = gateCapture({
      body: { sysRspHead: { code: "00000000000" }, bodyBusi: { token: JWT, operNo: "zhuanban6" } },
    });
    const result = await loginWithMsgCode(anonConfig, "13800001111", "123456", { fetchImpl });
    const headers = getInit()?.headers as Record<string, string>;
    expect(headers["Cookie"]).toBeUndefined();
    expect(JSON.parse(String(getInit()?.body))).toEqual({ phone: "13800001111", msgCode: "123456", loginType: "01" });
    expect(result.token).toBe(JWT);
    expect(result.operNo).toBe("zhuanban6");
  });

  it("登录成功但 bodyBusi 缺 operNo 时返回空串（由命令层拒绝保存）", async () => {
    const { fetchImpl } = gateCapture({
      body: { sysRspHead: { code: "00000000000" }, bodyBusi: { token: JWT } },
    });
    const result = await loginWithMsgCode(anonConfig, "13800001111", "123456", { fetchImpl });
    expect(result.operNo).toBe("");
  });
});
