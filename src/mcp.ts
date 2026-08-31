import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

import {
  callFxTwitter,
  type FxTwitterClientOptions,
  type FxTwitterResult,
  type QueryParameters,
} from "./fxtwitter";

export const TOOL_NAMES = [
  "get_post",
  "list_post_reposters",
  "list_post_quotes",
  "get_thread",
  "get_conversation",
  "list_user_statuses",
  "list_user_articles",
  "get_user_about",
  "list_user_media",
  "list_user_followers",
  "list_user_following",
  "get_user_profile",
  "search_posts",
  "search_users",
  "get_typeahead",
  "get_trends",
] as const;

const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const postIdSchema = z
  .string()
  .regex(/^\d{2,20}$/, "post_id must be a 2-20 digit snowflake ID")
  .describe("X/Twitter post snowflake ID as a numeric string");

const handleSchema = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .transform((value) => (value.startsWith("@") ? value.slice(1) : value))
  .refine((value) => value.length > 0, "handle must not be empty")
  .describe("Username with or without @, or id:<numeric user ID>");

const cursorSchema = z
  .string()
  .min(1)
  .max(4096)
  .optional()
  .describe("Pagination cursor.bottom from the previous response");

const languageSchema = z
  .string()
  .trim()
  .min(1)
  .max(35)
  .optional()
  .describe("Translation language, such as en, ja, es, or zh-cn");

const count100Schema = z
  .number()
  .int()
  .min(1)
  .max(100)
  .optional()
  .describe("Number of results to return, from 1 to 100");

function formatToolResult(result: FxTwitterResult): CallToolResult {
  if (result.ok) {
    return {
      content: [{ type: "text", text: JSON.stringify(result.data, null, 2) }],
    };
  }

  const details = result.data === undefined ? "" : `\n${JSON.stringify(result.data, null, 2)}`;
  const retryAfter = result.retryAfter === undefined ? "" : ` Retry after: ${result.retryAfter}.`;
  return {
    isError: true,
    content: [{ type: "text", text: `${result.message}${retryAfter}${details}` }],
  };
}

export function createFxTwitterMcpServer(options: FxTwitterClientOptions = {}): McpServer {
  const server = new McpServer({ name: "fxtwitter-mcp", version: "1.0.0" });

  const run = async (
    pathSegments: readonly string[],
    query: QueryParameters = {},
  ): Promise<CallToolResult> => formatToolResult(await callFxTwitter(pathSegments, query, options));

  server.registerTool(
    "get_post",
    {
      title: "Get FxTwitter post",
      description: "Get one X/Twitter post by its numeric snowflake ID.",
      inputSchema: z.object({
        post_id: postIdSchema,
        include_about_account: z
          .boolean()
          .optional()
          .describe("Include About Account metadata when available"),
        lang: languageSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    ({ post_id, include_about_account, lang }) =>
      run(["2", "status", post_id], {
        about_account: include_about_account ? "1" : undefined,
        lang,
      }),
  );

  server.registerTool(
    "list_post_reposters",
    {
      title: "List post reposters",
      description: "List users who reposted an X/Twitter post.",
      inputSchema: z.object({ post_id: postIdSchema, count: count100Schema, cursor: cursorSchema }),
      annotations: readOnlyAnnotations,
    },
    ({ post_id, count, cursor }) =>
      run(["2", "status", post_id, "reposts"], { count, cursor }),
  );

  server.registerTool(
    "list_post_quotes",
    {
      title: "List quoted posts",
      description: "List posts that quote an X/Twitter post.",
      inputSchema: z.object({
        post_id: postIdSchema,
        count: count100Schema,
        cursor: cursorSchema,
        lang: languageSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    ({ post_id, count, cursor, lang }) =>
      run(["2", "status", post_id, "quotes"], { count, cursor, lang }),
  );

  server.registerTool(
    "get_thread",
    {
      title: "Get unrolled thread",
      description: "Get an unrolled X/Twitter thread containing the specified post.",
      inputSchema: z.object({
        post_id: postIdSchema,
        include_about_account: z.boolean().optional(),
        lang: languageSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    ({ post_id, include_about_account, lang }) =>
      run(["2", "thread", post_id], {
        about_account: include_about_account ? "1" : undefined,
        lang,
      }),
  );

  server.registerTool(
    "get_conversation",
    {
      title: "Get conversation",
      description: "Get an unrolled X/Twitter thread and its replies.",
      inputSchema: z.object({
        post_id: postIdSchema,
        ranking_mode: z
          .enum(["likes", "recency"])
          .optional()
          .describe("Reply ranking; FxTwitter defaults to likes"),
        cursor: cursorSchema,
        include_about_account: z.boolean().optional(),
        lang: languageSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    ({ post_id, ranking_mode, cursor, include_about_account, lang }) =>
      run(["2", "conversation", post_id], {
        ranking_mode,
        cursor,
        about_account: include_about_account ? "1" : undefined,
        lang,
      }),
  );

  server.registerTool(
    "list_user_statuses",
    {
      title: "List user posts",
      description: "List recent posts from an X/Twitter user profile.",
      inputSchema: z.object({
        handle: handleSchema,
        count: count100Schema,
        cursor: cursorSchema,
        since: z
          .number()
          .nonnegative()
          .optional()
          .describe("Unix timestamp in seconds, or milliseconds when at least 1e12"),
        include_replies: z.boolean().optional(),
        group_threads: z.boolean().optional(),
        lang: languageSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    ({ handle, count, cursor, since, include_replies, group_threads, lang }) =>
      run(["2", "profile", handle, "statuses"], {
        count,
        cursor,
        since,
        with_replies: include_replies ? "1" : undefined,
        groupthreads: group_threads ? "1" : undefined,
        lang,
      }),
  );

  server.registerTool(
    "list_user_articles",
    {
      title: "List user articles",
      description: "List X Articles published by a user.",
      inputSchema: z.object({
        handle: handleSchema,
        count: count100Schema,
        cursor: cursorSchema,
        lang: languageSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    ({ handle, count, cursor, lang }) =>
      run(["2", "profile", handle, "articles"], { count, cursor, lang }),
  );

  server.registerTool(
    "get_user_about",
    {
      title: "Get About Account stats",
      description: "Get About Account statistics for an X/Twitter user.",
      inputSchema: z.object({ handle: handleSchema }),
      annotations: readOnlyAnnotations,
    },
    ({ handle }) => run(["2", "profile", handle, "about"]),
  );

  server.registerTool(
    "list_user_media",
    {
      title: "List user media posts",
      description: "List posts containing media from an X/Twitter user.",
      inputSchema: z.object({
        handle: handleSchema,
        count: count100Schema,
        cursor: cursorSchema,
        lang: languageSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    ({ handle, count, cursor, lang }) =>
      run(["2", "profile", handle, "media"], { count, cursor, lang }),
  );

  server.registerTool(
    "list_user_followers",
    {
      title: "List user followers",
      description: "List followers of an X/Twitter user.",
      inputSchema: z.object({ handle: handleSchema, count: count100Schema, cursor: cursorSchema }),
      annotations: readOnlyAnnotations,
    },
    ({ handle, count, cursor }) =>
      run(["2", "profile", handle, "followers"], { count, cursor }),
  );

  server.registerTool(
    "list_user_following",
    {
      title: "List users followed",
      description: "List accounts followed by an X/Twitter user.",
      inputSchema: z.object({ handle: handleSchema, count: count100Schema, cursor: cursorSchema }),
      annotations: readOnlyAnnotations,
    },
    ({ handle, count, cursor }) =>
      run(["2", "profile", handle, "following"], { count, cursor }),
  );

  server.registerTool(
    "get_user_profile",
    {
      title: "Get user profile",
      description: "Get an X/Twitter user profile by handle or numeric user ID.",
      inputSchema: z.object({
        handle: handleSchema,
        include_about_account: z.boolean().optional(),
      }),
      annotations: readOnlyAnnotations,
    },
    ({ handle, include_about_account }) =>
      run(["2", "profile", handle], {
        about_account: include_about_account ? "1" : undefined,
      }),
  );

  server.registerTool(
    "search_posts",
    {
      title: "Search posts",
      description: "Search X/Twitter posts using FxTwitter search syntax.",
      inputSchema: z.object({
        query: z.string().trim().min(1).max(512).describe("Search query"),
        feed: z.enum(["latest", "top", "media"]).optional(),
        count: count100Schema,
        cursor: cursorSchema,
        lang: languageSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    ({ query, feed, count, cursor, lang }) =>
      run(["2", "search"], { q: query, feed, count, cursor, lang }),
  );

  server.registerTool(
    "search_users",
    {
      title: "Search users",
      description: "Search X/Twitter user profiles.",
      inputSchema: z.object({
        query: z.string().trim().min(1).max(512).describe("User search query"),
        count: count100Schema,
        cursor: cursorSchema,
        lang: languageSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    ({ query, count, cursor, lang }) =>
      run(["2", "search", "users"], { q: query, count, cursor, lang }),
  );

  server.registerTool(
    "get_typeahead",
    {
      title: "Get search suggestions",
      description: "Get X/Twitter search typeahead suggestions for events, users, and topics.",
      inputSchema: z.object({
        query: z.string().trim().min(1).max(512).describe("Suggestion prefix or query"),
        result_types: z
          .array(z.enum(["events", "users", "topics"]))
          .min(1)
          .max(3)
          .optional(),
        source: z.string().trim().min(1).max(100).optional(),
      }),
      annotations: readOnlyAnnotations,
    },
    ({ query, result_types, source }) =>
      run(["2", "typeahead"], {
        q: query,
        result_type: result_types?.join(","),
        src: source,
      }),
  );

  server.registerTool(
    "get_trends",
    {
      title: "Get trending topics",
      description: "Get currently trending topics from X/Twitter.",
      inputSchema: z.object({
        count: z.number().int().min(1).max(50).optional(),
      }),
      annotations: readOnlyAnnotations,
    },
    ({ count }) => run(["2", "trends"], { count }),
  );

  return server;
}

export const mcpHandler = createMcpHandler(() => createFxTwitterMcpServer(), {
  route: "/mcp",
  onerror(error) {
    console.error(
      JSON.stringify({ message: "MCP request failed", error: error.message, service: "fxtwitter-mcp" }),
    );
  },
});
