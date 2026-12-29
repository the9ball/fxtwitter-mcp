import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import worker from "../src/index";
import { TOOL_NAMES } from "../src/mcp";
import { parsePostUrl } from "../src/post-url";
import {
  allowAllRateLimiter,
  POST_ID,
  POST_URL,
  QUOTED_POST_ID,
  QUOTED_POST_URL,
  quotedStatus,
  statusPayload,
  tombstonePayload,
} from "./fixtures";
import { network } from "./network";

const STATUS_API_URL = `https://api.fxtwitter.com/2/status/${POST_ID}`;

const DEFAULT_ENV: Partial<Env> = {
  FXTWITTER_RATE_LIMITER: allowAllRateLimiter as unknown as RateLimit,
};

function createWorkerFetch(env: Partial<Env> = DEFAULT_ENV): typeof fetch {
  return async (input, init) => {
    const source = new Request(input, init);
    const headers = new Headers(source.headers);
    headers.set("Host", new URL(source.url).host);
    const request = new Request(source, { headers });
    return worker.fetch(request, env as Env);
  };
}

async function createClient(env: Partial<Env> = DEFAULT_ENV): Promise<Client> {
  const client = new Client({ name: "fxtwitter-mcp-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
    fetch: createWorkerFetch(env),
  });
  await client.connect(transport);
  return client;
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  env: Partial<Env> = DEFAULT_ENV,
): Promise<{ isError: boolean; text: string }> {
  const client = await createClient(env);
  try {
    const result = await client.callTool({ name, arguments: args });
    const first = result.content[0];
    return {
      isError: result.isError === true,
      text: first?.type === "text" ? first.text : "",
    };
  } finally {
    await client.close();
  }
}

function serveStatus(body: Record<string, unknown>, requested: string[] = []): void {
  network.use(
    http.get(/^https:\/\/api\.fxtwitter\.com\//, ({ request }) => {
      requested.push(request.url);
      return HttpResponse.json(body);
    }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Hono routes", () => {
  it("returns service metadata from the root route", async () => {
    const response = await worker.fetch(new Request("http://localhost/"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      name: "fxtwitter-mcp",
      version: "1.0.0",
      description: "Read-only MCP server for public X posts and their media, via the FxTwitter API",
      mcp_endpoint: "/mcp",
      health_endpoint: "/health",
      tool_count: 2,
      authentication: "none",
      upstream: "https://api.fxtwitter.com",
    });
  });

  it("returns a static health response", async () => {
    const response = await worker.fetch(new Request("http://localhost/health"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      service: "fxtwitter-mcp",
      version: "1.0.0",
    });
  });

  it("returns a JSON 404 response", async () => {
    const response = await worker.fetch(new Request("http://localhost/missing"));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found", path: "/missing" });
  });

  it("rejects an untrusted browser Origin before processing MCP", async () => {
    const response = await worker.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );

    expect(response.status).toBe(403);
  });
});

describe("MCP interface", () => {
  it("advertises only get_post and get_post_media as read-only tools", async () => {
    const client = await createClient();
    try {
      const { tools } = await client.listTools();

      expect(tools.map((tool) => tool.name)).toEqual(["get_post", "get_post_media"]);
      expect(TOOL_NAMES).toEqual(["get_post", "get_post_media"]);
      for (const tool of tools) {
        expect(tool.annotations).toMatchObject({
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        });
      }
    } finally {
      await client.close();
    }
  });

  it("returns the text, author and date from get_post", async () => {
    const requested: string[] = [];
    serveStatus(statusPayload(), requested);

    const result = await callTool("get_post", {
      url: `https://twitter.com/example/status/${POST_ID}?s=20#frag`,
    });

    expect(requested).toEqual([STATUS_API_URL]);
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text)).toMatchObject({
      id: POST_ID,
      url: POST_URL,
      text: "Hello world",
      created_at: "Mon Dec 28 12:00:00 +0000 2026",
      created_timestamp: 1_798_459_200,
      author: { id: "783214", name: "Example", screen_name: "example" },
      counts: { replies: 1, reposts: 2, quotes: 3, likes: 4, bookmarks: 5, views: 6 },
      media_count: 3,
    });
  });

  it("returns the quoted post from get_post with one upstream call", async () => {
    const requested: string[] = [];
    serveStatus(statusPayload({ quote: quotedStatus() }), requested);

    const result = await callTool("get_post", { url: POST_URL });

    expect(requested).toEqual([STATUS_API_URL]);
    expect(result.isError).toBe(false);
    const summary = JSON.parse(result.text);
    expect(summary).toMatchObject({
      id: POST_ID,
      text: "Hello world",
      quote: {
        available: true,
        url: QUOTED_POST_URL,
        text: "Quoted text",
        author: { screen_name: "quoted" },
        media_count: 1,
      },
    });

    // The quoted post URL is accepted by the tools as is.
    expect(parsePostUrl(summary.quote.url)).toEqual({ ok: true, id: QUOTED_POST_ID });
  });

  it("returns quote null from get_post for a post that quotes nothing", async () => {
    serveStatus(statusPayload());

    const result = await callTool("get_post", { url: POST_URL });

    expect(JSON.parse(result.text).quote).toBeNull();
  });

  it("returns only the reason when the quoted post is a tombstone", async () => {
    serveStatus(
      statusPayload({
        quote: { type: "tombstone", provider: "twitter", reason: "private", message: "Private" },
      }),
    );

    const result = await callTool("get_post", { url: POST_URL });

    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text).quote).toEqual({ available: false, reason: "private" });
  });

  it("returns media URLs, thumbnails and alt text from get_post_media", async () => {
    const requested: string[] = [];
    serveStatus(statusPayload(), requested);

    const result = await callTool("get_post_media", { url: POST_URL });

    expect(requested).toEqual([STATUS_API_URL]);
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text)).toMatchObject({
      id: POST_ID,
      media: [
        {
          type: "photo",
          url: "https://pbs.twimg.com/media/photo.jpg",
          thumbnail_url: null,
          width: 1200,
          height: 800,
          alt_text: "A photo",
          duration: null,
        },
        {
          type: "video",
          url: "https://video.twimg.com/video.mp4",
          thumbnail_url: "https://pbs.twimg.com/thumb.jpg",
          width: 1280,
          height: 720,
          alt_text: null,
          duration: 12.5,
        },
        {
          type: "gif",
          url: "https://video.twimg.com/gif.mp4",
          thumbnail_url: "https://pbs.twimg.com/gif.jpg",
        },
      ],
    });
  });

  it.each([
    ["an API error code", { code: 404, message: "Not found" }, "did not return code 200"],
    ["a different post ID", statusPayload({ id: "999" }), "different post ID"],
    ["a tombstone", tombstonePayload(), "not available as a public status"],
  ])("returns a tool error for %s", async (_name, body, message) => {
    serveStatus(body);

    for (const tool of TOOL_NAMES) {
      const result = await callTool(tool, { url: POST_URL });
      expect(result.isError).toBe(true);
      expect(result.text).toContain(message);
    }
  });

  it("rejects a non-standard URL without calling upstream", async () => {
    const requested: string[] = [];
    serveStatus(statusPayload(), requested);

    const result = await callTool("get_post", {
      url: `https://x.com/example/status/${POST_ID}/photo/1`,
    });

    expect(result.isError).toBe(true);
    expect(requested).toEqual([]);
  });

  it("returns a tool error when the rate limit is exceeded", async () => {
    const requested: string[] = [];
    serveStatus(statusPayload(), requested);
    const limiter = { limit: vi.fn(async () => ({ success: false })) };

    const result = await callTool(
      "get_post",
      { url: POST_URL },
      { FXTWITTER_RATE_LIMITER: limiter as unknown as RateLimit },
    );

    expect(result.isError).toBe(true);
    expect(result.text).toContain("Rate limit exceeded");
    expect(limiter.limit).toHaveBeenCalledWith({ key: "fxtwitter-upstream" });
    expect(requested).toEqual([]);
  });

  it("does not call upstream when the rate limit binding is missing", async () => {
    const requested: string[] = [];
    serveStatus(statusPayload(), requested);

    const result = await callTool("get_post", { url: POST_URL }, {});

    expect(result.isError).toBe(true);
    expect(result.text).toContain("Rate limiting is not configured");
    expect(requested).toEqual([]);
  });

  it("logs only the tool, result category and duration", async () => {
    serveStatus(statusPayload({ quote: quotedStatus() }));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await callTool("get_post", { url: POST_URL });

    const lines = log.mock.calls.map((args) => args.map(String).join(" "));
    const toolLine = lines.find((line) => line.includes('"tool_call"'));
    expect(toolLine).toBeDefined();
    expect(Object.keys(JSON.parse(toolLine ?? "{}")).sort()).toEqual(
      ["duration_ms", "message", "result", "service", "tool"].sort(),
    );
    for (const line of lines) {
      expect(line).not.toContain(POST_ID);
      expect(line).not.toContain("Quoted text");
      expect(line).not.toContain("quoted/status");
      expect(line).not.toContain("Hello world");
      expect(line).not.toContain("pbs.twimg.com");
    }
  });
});
