import { describe, expect, it } from "vitest";

import {
  callFxTwitter,
  createFxTwitterUrl,
  FXTWITTER_USER_AGENT,
} from "../src/fxtwitter";

describe("createFxTwitterUrl", () => {
  it("encodes path segments and omits undefined query values", () => {
    const url = createFxTwitterUrl(["2", "profile", "id:783214", "statuses"], {
      count: 20,
      cursor: undefined,
      lang: "ja",
    });

    expect(url.toString()).toBe(
      "https://api.fxtwitter.com/2/profile/id%3A783214/statuses?count=20&lang=ja",
    );
  });
});

describe("callFxTwitter", () => {
  it("returns parsed JSON for a successful response", async () => {
    const result = await callFxTwitter(["2", "status", "1234567890"], {}, {
      fetcher: async (_input, init) => {
        const headers = new Headers(init?.headers);
        expect(headers.get("Accept")).toBe("application/json");
        expect(headers.get("User-Agent")).toBe(FXTWITTER_USER_AGENT);
        return Response.json({ code: 200, status: { id: "1234567890" } });
      },
    });

    expect(result).toEqual({
      ok: true,
      status: 200,
      data: { code: 200, status: { id: "1234567890" } },
    });
  });

  it("treats an API error code inside HTTP 200 as an error", async () => {
    const result = await callFxTwitter(["2", "status", "1234567890"], {}, {
      fetcher: async () => Response.json({ code: 404, message: "Not found" }),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(200);
      expect(result.message).toContain("API code 404");
    }
  });

  it("returns a normal empty result for HTTP 204", async () => {
    const result = await callFxTwitter(["2", "profile", "example", "statuses"], {}, {
      fetcher: async () => new Response(null, { status: 204 }),
    });

    expect(result).toEqual({
      ok: true,
      status: 204,
      data: { code: 204, message: "No content" },
    });
  });

  it("rejects invalid JSON", async () => {
    const result = await callFxTwitter(["2", "trends"], {}, {
      fetcher: async () => new Response("not json", { status: 200 }),
    });

    expect(result).toMatchObject({
      ok: false,
      status: 200,
      message: "FxTwitter API returned an invalid JSON response.",
    });
  });

  it("rejects a response larger than the configured limit", async () => {
    const result = await callFxTwitter(["2", "trends"], {}, {
      fetcher: async () =>
        new Response(JSON.stringify({ code: 200, data: "large" }), {
          headers: { "Content-Length": "100" },
        }),
      maxResponseBytes: 10,
    });

    expect(result).toMatchObject({
      ok: false,
      status: 200,
      message: "FxTwitter API response exceeded the 10-byte limit.",
    });
  });

  it("reports network failures without throwing", async () => {
    const result = await callFxTwitter(["2", "trends"], {}, {
      fetcher: async () => {
        throw new Error("offline");
      },
    });

    expect(result).toEqual({
      ok: false,
      message: "FxTwitter API request failed: offline",
    });
  });

  it("reports timeouts without throwing", async () => {
    const result = await callFxTwitter(["2", "trends"], {}, {
      timeoutMs: 5,
      fetcher: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new Error("aborted")),
            { once: true },
          );
        }),
    });

    expect(result).toEqual({
      ok: false,
      message: "FxTwitter API request timed out after 5 ms.",
    });
  });
});
