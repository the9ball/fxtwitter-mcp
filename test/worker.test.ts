import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import worker from "../src/index";
import { TOOL_NAMES } from "../src/mcp";
import { network } from "./network";

const workerFetch: typeof fetch = async (input, init) => {
  const source = new Request(input, init);
  const headers = new Headers(source.headers);
  headers.set("Host", new URL(source.url).host);
  const request = new Request(source, { headers });
  return worker.fetch(request);
};

async function createClient(): Promise<Client> {
  const client = new Client({ name: "fxtwitter-mcp-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
    fetch: workerFetch,
  });
  await client.connect(transport);
  return client;
}

describe("Hono routes", () => {
  it("returns service metadata from the root route", async () => {
    const response = await worker.fetch(new Request("http://localhost/"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      name: "fxtwitter-mcp",
      version: "1.0.0",
      description: "Remote MCP server for the FxTwitter API",
      mcp_endpoint: "/mcp",
      health_endpoint: "/health",
      tool_count: 16,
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
  it("advertises all 16 read-only tools", async () => {
    const client = await createClient();
    try {
      const { tools } = await client.listTools();

      expect(tools.map((tool) => tool.name)).toEqual(TOOL_NAMES);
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

  it("maps every tool to the expected FxTwitter v2 request", async () => {
    const requestedUrls: string[] = [];
    network.use(
      http.get(/^https:\/\/api\.fxtwitter\.com\//, ({ request }) => {
        requestedUrls.push(request.url);
        return HttpResponse.json({ code: 200, ok: true });
      }),
    );

    const cases = [
      {
        name: "get_post",
        arguments: { post_id: "1234567890", include_about_account: true, lang: "ja" },
        url: "https://api.fxtwitter.com/2/status/1234567890?about_account=1&lang=ja",
      },
      {
        name: "list_post_reposters",
        arguments: { post_id: "1234567890", count: 2, cursor: "next" },
        url: "https://api.fxtwitter.com/2/status/1234567890/reposts?count=2&cursor=next",
      },
      {
        name: "list_post_quotes",
        arguments: { post_id: "1234567890", count: 3, lang: "en" },
        url: "https://api.fxtwitter.com/2/status/1234567890/quotes?count=3&lang=en",
      },
      {
        name: "get_thread",
        arguments: { post_id: "1234567890", include_about_account: true },
        url: "https://api.fxtwitter.com/2/thread/1234567890?about_account=1",
      },
      {
        name: "get_conversation",
        arguments: { post_id: "1234567890", ranking_mode: "recency", cursor: "next" },
        url: "https://api.fxtwitter.com/2/conversation/1234567890?ranking_mode=recency&cursor=next",
      },
      {
        name: "list_user_statuses",
        arguments: {
          handle: "@example",
          count: 4,
          since: 1_700_000_000,
          include_replies: true,
          group_threads: true,
        },
        url: "https://api.fxtwitter.com/2/profile/example/statuses?count=4&since=1700000000&with_replies=1&groupthreads=1",
      },
      {
        name: "list_user_articles",
        arguments: { handle: "example", count: 5, lang: "ja" },
        url: "https://api.fxtwitter.com/2/profile/example/articles?count=5&lang=ja",
      },
      {
        name: "get_user_about",
        arguments: { handle: "example" },
        url: "https://api.fxtwitter.com/2/profile/example/about",
      },
      {
        name: "list_user_media",
        arguments: { handle: "example", cursor: "next" },
        url: "https://api.fxtwitter.com/2/profile/example/media?cursor=next",
      },
      {
        name: "list_user_followers",
        arguments: { handle: "example", count: 6 },
        url: "https://api.fxtwitter.com/2/profile/example/followers?count=6",
      },
      {
        name: "list_user_following",
        arguments: { handle: "example", count: 7 },
        url: "https://api.fxtwitter.com/2/profile/example/following?count=7",
      },
      {
        name: "get_user_profile",
        arguments: { handle: "id:783214", include_about_account: true },
        url: "https://api.fxtwitter.com/2/profile/id%3A783214?about_account=1",
      },
      {
        name: "search_posts",
        arguments: { query: "hello world", feed: "top", count: 8, lang: "ja" },
        url: "https://api.fxtwitter.com/2/search?q=hello+world&feed=top&count=8&lang=ja",
      },
      {
        name: "search_users",
        arguments: { query: "Oga Tomo", count: 9 },
        url: "https://api.fxtwitter.com/2/search/users?q=Oga+Tomo&count=9",
      },
      {
        name: "get_typeahead",
        arguments: { query: "cloud", result_types: ["users", "topics"], source: "search_box" },
        url: "https://api.fxtwitter.com/2/typeahead?q=cloud&result_type=users%2Ctopics&src=search_box",
      },
      {
        name: "get_trends",
        arguments: { count: 10 },
        url: "https://api.fxtwitter.com/2/trends?count=10",
      },
    ] as const;

    const client = await createClient();
    try {
      for (const testCase of cases) {
        const result = await client.callTool({
          name: testCase.name,
          arguments: testCase.arguments,
        });
        expect(result.isError).not.toBe(true);
      }
    } finally {
      await client.close();
    }

    expect(requestedUrls).toEqual(cases.map((testCase) => testCase.url));
  });

  it("surfaces an FxTwitter payload error as an MCP tool error", async () => {
    network.use(
      http.get("https://api.fxtwitter.com/2/status/1234567890", () =>
        HttpResponse.json({ code: 404, message: "Not found" }),
      ),
    );

    const client = await createClient();
    try {
      const result = await client.callTool({
        name: "get_post",
        arguments: { post_id: "1234567890" },
      });

      expect(result.isError).toBe(true);
      const firstContent = result.content[0];
      expect(firstContent?.type).toBe("text");
      if (firstContent?.type === "text") {
        expect(firstContent.text).toContain("API code 404");
      }
    } finally {
      await client.close();
    }
  });
});
