import { describe, expect, it } from "vitest";

import {
  createStatusUrl,
  fetchStatus,
  FXTWITTER_USER_AGENT,
  RATE_LIMIT_KEY,
} from "../src/fxtwitter";
import { allowAllRateLimiter, POST_ID, statusPayload, tombstonePayload } from "./fixtures";

describe("createStatusUrl", () => {
  it("builds the fixed status URL without a query", () => {
    expect(createStatusUrl(POST_ID).toString()).toBe(
      `https://api.fxtwitter.com/2/status/${POST_ID}`,
    );
  });

  it("refuses anything but ASCII digits", () => {
    expect(() => createStatusUrl("../trends")).toThrow(TypeError);
    expect(() => createStatusUrl("１２３")).toThrow(TypeError);
  });
});

describe("fetchStatus", () => {
  it("returns the status for a valid public post", async () => {
    const result = await fetchStatus(POST_ID, {
      rateLimiter: allowAllRateLimiter,
      fetcher: async (input, init) => {
        expect(String(input)).toBe(`https://api.fxtwitter.com/2/status/${POST_ID}`);
        const headers = new Headers(init?.headers);
        expect(headers.get("Accept")).toBe("application/json");
        expect(headers.get("User-Agent")).toBe(FXTWITTER_USER_AGENT);
        expect(headers.has("Cookie")).toBe(false);
        expect(headers.has("Authorization")).toBe(false);
        expect(init?.redirect).toBe("manual");
        return Response.json(statusPayload());
      },
    });

    expect(result.ok).toBe(true);
  });

  it.each([
    ["a redirect", () => new Response(null, { status: 302, headers: { Location: "https://example.com/" } }), "http_error"],
    ["HTTP 404", () => Response.json({ code: 404, message: "Not found" }, { status: 404 }), "http_error"],
    ["an API error code in HTTP 200", () => Response.json({ code: 404, message: "Not found" }), "api_error"],
    ["a missing code", () => Response.json({ status: {} }), "api_error"],
    ["a tombstone", () => Response.json(tombstonePayload()), "not_status"],
    ["a missing status", () => Response.json({ code: 200 }), "not_status"],
    ["a different ID", () => Response.json(statusPayload({ id: "999" })), "id_mismatch"],
    ["a numeric ID", () => Response.json(statusPayload({ id: Number(POST_ID) })), "id_mismatch"],
    [
      "a protected author",
      () =>
        Response.json(
          statusPayload({ author: { id: "1", screen_name: "example", protected: true } }),
        ),
      "unavailable",
    ],
    [
      "an author without the protected flag",
      () => Response.json(statusPayload({ author: { id: "1", screen_name: "example" } })),
      "unavailable",
    ],
    ["another provider", () => Response.json(statusPayload({ provider: "bluesky" })), "unavailable"],
    ["invalid JSON", () => new Response("not json", { status: 200 }), "invalid_json"],
    [
      "a status with only type, id, provider and author",
      () =>
        Response.json({
          code: 200,
          status: { type: "status", id: POST_ID, provider: "twitter", author: { protected: false } },
        }),
      "missing_field",
    ],
    ["a missing text", () => Response.json(statusPayload({ text: undefined })), "missing_field"],
    ["a missing URL", () => Response.json(statusPayload({ url: undefined })), "missing_field"],
    ["a missing date", () => Response.json(statusPayload({ created_at: undefined })), "missing_field"],
    [
      "a missing timestamp",
      () => Response.json(statusPayload({ created_timestamp: "1798459200" })),
      "missing_field",
    ],
    [
      "an author without a screen name",
      () => Response.json(statusPayload({ author: { id: "1", protected: false } })),
      "missing_field",
    ],
  ])("fails on %s", async (_name, makeResponse, category) => {
    const result = await fetchStatus(POST_ID, {
      rateLimiter: allowAllRateLimiter,
      fetcher: async () => makeResponse(),
    });

    expect(result).toMatchObject({ ok: false, category });
  });

  it("accepts an empty post text", async () => {
    const result = await fetchStatus(POST_ID, {
      rateLimiter: allowAllRateLimiter,
      fetcher: async () => Response.json(statusPayload({ text: "" })),
    });

    expect(result.ok).toBe(true);
  });

  it("rejects a response larger than the configured limit", async () => {
    const result = await fetchStatus(POST_ID, {
      rateLimiter: allowAllRateLimiter,
      fetcher: async () =>
        new Response(JSON.stringify(statusPayload()), { headers: { "Content-Length": "100" } }),
      maxResponseBytes: 10,
    });

    expect(result).toMatchObject({
      ok: false,
      category: "too_large",
      message: "FxTwitter API response exceeded the 10-byte limit.",
    });
  });

  it("reports network failures without throwing", async () => {
    const result = await fetchStatus(POST_ID, {
      rateLimiter: allowAllRateLimiter,
      fetcher: async () => {
        throw new Error("offline");
      },
    });

    expect(result).toMatchObject({
      ok: false,
      category: "network_error",
      message: "FxTwitter API request failed: offline",
    });
  });

  it("reports timeouts without throwing", async () => {
    const result = await fetchStatus(POST_ID, {
      rateLimiter: allowAllRateLimiter,
      timeoutMs: 5,
      fetcher: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        }),
    });

    expect(result).toMatchObject({
      ok: false,
      category: "timeout",
      message: "FxTwitter API request timed out after 5 ms.",
    });
  });

  it("checks the rate limiter with the shared key before calling upstream", async () => {
    const keys: string[] = [];
    let fetched = false;
    const result = await fetchStatus(POST_ID, {
      rateLimiter: {
        limit: async ({ key }) => {
          keys.push(key);
          return { success: false };
        },
      },
      fetcher: async () => {
        fetched = true;
        return Response.json(statusPayload());
      },
    });

    expect(keys).toEqual([RATE_LIMIT_KEY]);
    expect(fetched).toBe(false);
    expect(result).toMatchObject({ ok: false, category: "rate_limited" });
  });
  it("does not call upstream when no rate limiter is configured", async () => {
    let fetched = false;
    const result = await fetchStatus(POST_ID, {
      fetcher: async () => {
        fetched = true;
        return Response.json(statusPayload());
      },
    });

    expect(fetched).toBe(false);
    expect(result).toMatchObject({ ok: false, category: "rate_limiter_unavailable" });
  });

  it("does not call upstream when the rate limit check throws", async () => {
    let fetched = false;
    const result = await fetchStatus(POST_ID, {
      rateLimiter: {
        limit: async () => {
          throw new Error("binding failure");
        },
      },
      fetcher: async () => {
        fetched = true;
        return Response.json(statusPayload());
      },
    });

    expect(fetched).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      category: "rate_limiter_unavailable",
      message: "The rate limit check failed, so the request was not sent.",
    });
  });
});
