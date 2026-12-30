import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

import { fetchStatus, type FxStatus, type FxTwitterClientOptions } from "./fxtwitter";
import { parsePostUrl, MAX_POST_URL_LENGTH } from "./post-url";
import { toPostMedia, toPostSummary } from "./post";

export const TOOL_NAMES = ["get_post", "get_post_media"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const postUrlSchema = z
  .string()
  .min(1)
  .max(MAX_POST_URL_LENGTH)
  .describe("Public X post URL, such as https://x.com/{user}/status/{id}");

/**
 * Log only the tool name, the result category and the duration. Post URLs, IDs, text,
 * media URLs and raw requests are never logged.
 */
function logToolCall(tool: ToolName, result: string, startedAt: number): void {
  console.log(
    JSON.stringify({
      message: "tool_call",
      service: "fxtwitter-mcp",
      tool,
      result,
      duration_ms: Date.now() - startedAt,
    }),
  );
}

function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

async function runPostTool(
  tool: ToolName,
  url: string,
  options: FxTwitterClientOptions,
  format: (id: string, status: FxStatus) => unknown,
): Promise<CallToolResult> {
  const startedAt = Date.now();
  const parsed = parsePostUrl(url);
  if (!parsed.ok) {
    logToolCall(tool, "invalid_input", startedAt);
    return errorResult(parsed.message);
  }

  const result = await fetchStatus(parsed.id, options);
  logToolCall(tool, result.ok ? "ok" : result.category, startedAt);
  if (!result.ok) {
    return errorResult(result.message);
  }

  return {
    content: [{ type: "text", text: JSON.stringify(format(parsed.id, result.status), null, 2) }],
  };
}

export function createFxTwitterMcpServer(options: FxTwitterClientOptions = {}): McpServer {
  const server = new McpServer({ name: "fxtwitter-mcp", version: "1.0.0" });

  server.registerTool(
    "get_post",
    {
      title: "Get public X post",
      description:
        "Get the text, author and date of one public X post from its https://x.com or https://twitter.com post URL. " +
        "If the post quotes another post, `quote` holds the quoted post's text, author, date and URL, " +
        "or `available: false` with a reason when the quoted post is not public; otherwise `quote` is null. " +
        "Linked pages and media are not fetched; when `quote.url` is not null, pass it to get_post_media for the quoted post's media, " +
        "or to get_post to see whether the quoted post quotes another post. " +
        "A successful result does not guarantee the post is still public.",
      inputSchema: z.object({ url: postUrlSchema }),
      annotations: readOnlyAnnotations,
    },
    ({ url }) => runPostTool("get_post", url, options, toPostSummary),
  );

  server.registerTool(
    "get_post_media",
    {
      title: "Get public X post media",
      description:
        "List the photos, videos and GIFs attached to one public X post: media URLs, thumbnails, sizes and alt text. " +
        "Media files are not downloaded. A successful result does not guarantee the post is still public.",
      inputSchema: z.object({ url: postUrlSchema }),
      annotations: readOnlyAnnotations,
    },
    ({ url }) => runPostTool("get_post_media", url, options, toPostMedia),
  );

  return server;
}

export function createFxTwitterMcpHandler(options: FxTwitterClientOptions = {}) {
  return createMcpHandler(() => createFxTwitterMcpServer(options), {
    route: "/mcp",
    onerror() {
      // Fixed content only: error messages can echo request data.
      console.error(
        JSON.stringify({ message: "mcp_error", service: "fxtwitter-mcp", result: "mcp_error" }),
      );
    },
  });
}
