import { describe, expect, it } from "vitest";
import { ApiError, assertBizSuccess, buildCookieHeader, fetchCompletePages, postJson, redact } from "../src/api/client.js";
import type { InvestConfig } from "../src/config.js";

const config: InvestConfig = {
  baseUrl: "https://ims.example.com:9110",
  operatorId: "tester",
  token: `eyJ${"u".repeat(12)}.${"v".repeat(12)}.${"w".repeat(12)}`,
  corpId: "10011",
  operNo: "tester",
  jsessionId: "unit-test-session",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("buildCookieHeader", () => {
  it("包含会话相关字段", () => {
    const cookie = buildCookieHeader(config);
    expect(cookie).toContain("corpId=10011");
    expect(cookie).toContain("operNo=tester");
    expect(cookie).toContain("JSESSIONID=unit-test-session");
    expect(cookie).toContain("token=");
  });

  it("缺少可选字段时仍生成基础 cookie", () => {
    const cookie = buildCookieHeader({ ...config, corpId: undefined, jsessionId: undefined });
    expect(cookie).not.toContain("corpId");
    expect(cookie).toContain("token=");
  });
});

describe("redact", () => {
  it("脱敏 JWT、opaque token 与 JSESSIONID", () => {
    const fakeJwt = `eyJ${"a".repeat(12)}.${"b".repeat(12)}.${"c".repeat(12)}`;
    const text = `失败 token=${fakeJwt} token opaque-secret JSESSIONID: session-secret 正文`;
    const masked = redact(text);
    expect(masked).not.toContain(fakeJwt);
    expect(masked).not.toContain("opaque-secret");
    expect(masked).not.toContain("session-secret");
    expect(masked).toContain("JSESSIONID=<redacted>");
    expect(masked).toContain("token=<redacted>");
  });
});

describe("assertBizSuccess", () => {
  it("成功场景不抛错", () => {
    expect(() => assertBizSuccess({ success: true, code: "000000", respCode: "8000" })).not.toThrow();
    expect(() => assertBizSuccess({ success: true, code: "200", respCode: "8000" })).not.toThrow();
    expect(() => assertBizSuccess({ success: true })).not.toThrow();
  });

  it("success=false 抛 ApiError 并带业务信息", () => {
    try {
      assertBizSuccess({ success: false, code: "000001", message: "参数错误", respCode: "9000", respMsg: "失败" });
      expect.unreachable();
    } catch (error) {
      const apiError = error as ApiError;
      expect(apiError).toBeInstanceOf(ApiError);
      expect(apiError.message).toContain("参数错误");
      expect(apiError.bizCode).toBe("000001");
      expect(apiError.respCode).toBe("9000");
    }
  });

  it("业务错误信息与详情不泄露配置凭据", () => {
    const secret = "opaque-secret";
    try {
      assertBizSuccess({
        success: false,
        code: "000001",
        message: `token ${secret}`,
        respMsg: `JSESSIONID=${secret}`,
      }, [secret]);
      expect.unreachable();
    } catch (error) {
      const apiError = error as ApiError;
      expect(apiError.message).not.toContain(secret);
      expect(apiError.bizMessage).not.toContain(secret);
      expect(apiError.respMsg).not.toContain(secret);
    }
  });

  it("data 为空抛错", () => {
    expect(() => assertBizSuccess(null)).toThrow(ApiError);
  });
});

describe("fetchCompletePages", () => {
  it("按 total 完整读取超过 500 条", async () => {
    const source = Array.from({ length: 620 }, (_, id) => ({ id: id + 1 }));
    const pages: number[] = [];
    const records = await fetchCompletePages({
      pageSize: 100,
      fetchPage: async (pageNo, pageSize) => {
        pages.push(pageNo);
        return { records: source.slice((pageNo - 1) * pageSize, pageNo * pageSize), total: source.length };
      },
    });
    expect(records).toHaveLength(620);
    expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("达到防御上限或空页早停时拒绝返回截断结果；并发新增导致 total 增长时仍按首屏快照读取", async () => {
    await expect(fetchCompletePages({
      pageSize: 2,
      maxPages: 2,
      fetchPage: async () => ({ records: [{ id: 1 }, { id: 2 }] }),
    })).rejects.toThrow(/防御上限/);

    await expect(fetchCompletePages({
      pageSize: 2,
      fetchPage: async (pageNo) => ({ records: pageNo === 1 ? [{ id: 1 }, { id: 2 }] : [{ id: 3 }], total: pageNo === 1 ? 3 : 4 }),
    })).resolves.toHaveLength(3);

    await expect(fetchCompletePages({
      pageSize: 2,
      fetchPage: async (pageNo) => ({ records: pageNo === 1 ? [{ id: 1 }] : [], total: 3 }),
    })).rejects.toThrow(/提前返回空页/);
  });
});

describe("postJson", () => {
  it("业务成功返回完整 envelope", async () => {
    let capturedBody: Record<string, unknown> | undefined;
    let capturedHeaders: Record<string, string> | undefined;
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      capturedHeaders = init?.headers as Record<string, string>;
      return jsonResponse({ code: 200, msg: null, data: { success: true, code: "000000" }, version: "2.0" });
    }) as unknown as typeof fetch;

    const envelope = await postJson(config, "/x", { operatorId: "tester", a: 1 }, { fetchImpl });
    expect(envelope.code).toBe(200);
    expect(capturedBody?.["operatorId"]).toBe("tester");
    expect(capturedHeaders?.["Content-Type"]).toBe("application/json;charset=UTF-8");
  });

  it("HTTP 错误抛 ApiError 且不泄露 token", async () => {
    const fetchImpl = (async () =>
      new Response(`token ${config.token} 未授权`, { status: 401 })) as unknown as typeof fetch;
    await expect(postJson(config, "/x", {}, { fetchImpl })).rejects.toThrow(/HTTP 401/);
    try {
      await postJson(config, "/x", {}, { fetchImpl });
    } catch (error) {
      expect((error as Error).message).not.toContain(config.token);
    }
  });

  it("顶层 code 非 200 抛错且脱敏凭据", async () => {
    const fetchImpl = (async () => jsonResponse({ code: 500, msg: `server error token ${config.token}` })) as unknown as typeof fetch;
    try {
      await postJson(config, "/x", {}, { fetchImpl });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toContain("code=500");
      expect((error as Error).message).not.toContain(config.token);
    }
  });

  it("非 JSON 响应抛错", async () => {
    const fetchImpl = (async () =>
      new Response("<html>login</html>", { status: 200 })) as unknown as typeof fetch;
    await expect(postJson(config, "/x", {}, { fetchImpl })).rejects.toThrow(/不是合法 JSON/);
  });

  it("超时抛 ApiError", async () => {
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const abortError = new Error("aborted");
          abortError.name = "AbortError";
          reject(abortError);
        });
      });
    }) as unknown as typeof fetch;

    await expect(postJson(config, "/x", {}, { fetchImpl, timeoutMs: 30 })).rejects.toThrow(/请求超时/);
  });
});
