import { Hono } from "hono";

import { createFxTwitterMcpHandler, TOOL_NAMES } from "./mcp";

const SERVICE_NAME = "fxtwitter-mcp";
const SERVICE_VERSION = "1.0.0";

const app = new Hono<{ Bindings: Env }>();

app.get("/", (context) =>
  context.json({
    name: SERVICE_NAME,
    version: SERVICE_VERSION,
    description: "Read-only MCP server for public X posts and their media, via the FxTwitter API",
    mcp_endpoint: "/mcp",
    health_endpoint: "/health",
    tool_count: TOOL_NAMES.length,
    authentication: "none",
    upstream: "https://api.fxtwitter.com",
  }),
);

app.get("/health", (context) =>
  context.json({ ok: true, service: SERVICE_NAME, version: SERVICE_VERSION }),
);

app.all("/mcp", (context) =>
  createFxTwitterMcpHandler({ rateLimiter: context.env?.FXTWITTER_RATE_LIMITER }).fetch(
    context.req.raw,
  ),
);

app.notFound((context) =>
  context.json({ error: "Not found", path: new URL(context.req.url).pathname }, 404),
);

app.onError((_error, context) => {
  // Fixed content only: no request URL, body or error details that might carry post data.
  console.error(
    JSON.stringify({ message: "unhandled_error", service: SERVICE_NAME, result: "internal_error" }),
  );
  return context.json({ error: "Internal server error" }, 500);
});

export default app;
