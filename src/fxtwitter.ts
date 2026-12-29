export const FXTWITTER_API_BASE_URL = "https://api.fxtwitter.com";
export const FXTWITTER_USER_AGENT =
  "fxtwitter-mcp/1.0 (+https://github.com/ogatomo21/fxtwitter-mcp)";
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
export const RATE_LIMIT_KEY = "fxtwitter-upstream";

/** The subset of a Workers Rate Limiting binding that the client uses. */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface FxTwitterClientOptions {
  fetcher?: typeof fetch;
  timeoutMs?: number;
  maxResponseBytes?: number;
  rateLimiter?: RateLimiter;
}

/** Result categories. They are safe to log: none of them carries post content or IDs. */
export type FailureCategory =
  | "rate_limited"
  | "rate_limiter_unavailable"
  | "timeout"
  | "network_error"
  | "http_error"
  | "too_large"
  | "invalid_json"
  | "api_error"
  | "not_status"
  | "id_mismatch"
  | "missing_field"
  | "unavailable";

export type FxStatus = Readonly<Record<string, unknown>>;

export type StatusResult =
  | { ok: true; status: FxStatus }
  | { ok: false; category: FailureCategory; message: string; httpStatus?: number };

class ResponseTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`FxTwitter API response exceeded the ${maxBytes}-byte limit.`);
    this.name = "ResponseTooLargeError";
  }
}

/** Build the fixed upstream URL. The ID must already be validated as ASCII digits. */
export function createStatusUrl(id: string): URL {
  if (!/^[0-9]{1,19}$/.test(id)) {
    throw new TypeError("Post ID must be 1-19 ASCII digits.");
  }
  return new URL(`/2/status/${id}`, FXTWITTER_API_BASE_URL);
}

async function readJsonWithLimit(response: Response, maxBytes: number): Promise<unknown> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new ResponseTooLargeError(maxBytes);
    }
  }

  if (response.body === null) {
    return undefined;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ResponseTooLargeError(maxBytes);
    }
    chunks.push(value);
  }

  if (totalBytes === 0) {
    return undefined;
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder().decode(body);
  const parsed: unknown = JSON.parse(text);
  return parsed;
}

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Fetch one post from `https://api.fxtwitter.com/2/status/{id}` and accept it only when
 * HTTP 200, `code === 200`, `status.type === "status"` and `status.id === id` all hold.
 * Tombstones, protected authors and any missing or mismatched field are failures.
 */
export async function fetchStatus(
  id: string,
  options: FxTwitterClientOptions = {},
): Promise<StatusResult> {
  const url = createStatusUrl(id);
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;

  // Fail closed: without a working rate limiter, upstream is never called.
  if (options.rateLimiter === undefined) {
    return {
      ok: false,
      category: "rate_limiter_unavailable",
      message: "Rate limiting is not configured on this server, so the request was not sent.",
    };
  }
  let allowed: boolean;
  try {
    ({ success: allowed } = await options.rateLimiter.limit({ key: RATE_LIMIT_KEY }));
  } catch {
    return {
      ok: false,
      category: "rate_limiter_unavailable",
      message: "The rate limit check failed, so the request was not sent.",
    };
  }
  if (allowed !== true) {
    return {
      ok: false,
      category: "rate_limited",
      message: "Rate limit exceeded for this server. Try again in a minute.",
    };
  }

  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    // No cookies or credentials are sent, and redirects are never followed.
    response = await fetcher(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": FXTWITTER_USER_AGENT,
      },
      redirect: "manual",
      signal,
    });
  } catch (error) {
    if (signal.aborted) {
      return {
        ok: false,
        category: "timeout",
        message: `FxTwitter API request timed out after ${timeoutMs} ms.`,
      };
    }
    return {
      ok: false,
      category: "network_error",
      message:
        error instanceof Error
          ? `FxTwitter API request failed: ${error.message}`
          : "FxTwitter API request failed.",
    };
  }

  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    return {
      ok: false,
      category: "http_error",
      httpStatus: response.status,
      message: `FxTwitter API returned HTTP ${response.status}.`,
    };
  }

  let data: unknown;
  try {
    data = await readJsonWithLimit(response, maxResponseBytes);
  } catch (error) {
    if (error instanceof ResponseTooLargeError) {
      return { ok: false, category: "too_large", httpStatus: 200, message: error.message };
    }
    return {
      ok: false,
      category: "invalid_json",
      httpStatus: 200,
      message: "FxTwitter API returned an invalid JSON response.",
    };
  }

  if (!isRecord(data) || data.code !== 200) {
    const code = isRecord(data) && typeof data.code === "number" ? `, API code ${data.code}` : "";
    return {
      ok: false,
      category: "api_error",
      httpStatus: 200,
      message: `FxTwitter API did not return code 200${code}.`,
    };
  }

  const status = data.status;
  if (!isRecord(status) || status.type !== "status") {
    return {
      ok: false,
      category: "not_status",
      httpStatus: 200,
      message:
        "The post is not available as a public status (it may be deleted, private, suspended or restricted).",
    };
  }

  if (typeof status.id !== "string" || status.id !== id) {
    return {
      ok: false,
      category: "id_mismatch",
      httpStatus: 200,
      message: "FxTwitter API returned a different post ID than requested.",
    };
  }

  const author = status.author;
  if (status.provider !== "twitter" || !isRecord(author) || author.protected !== false) {
    return {
      ok: false,
      category: "unavailable",
      httpStatus: 200,
      message: "The post could not be confirmed as a public X post.",
    };
  }

  // Main fields that the official schema marks as required. An empty text is valid.
  if (
    typeof status.text !== "string" ||
    typeof status.url !== "string" ||
    typeof status.created_at !== "string" ||
    typeof status.created_timestamp !== "number" ||
    typeof author.id !== "string" ||
    typeof author.screen_name !== "string"
  ) {
    return {
      ok: false,
      category: "missing_field",
      httpStatus: 200,
      message: "FxTwitter API response is missing required post fields.",
    };
  }

  return { ok: true, status };
}
