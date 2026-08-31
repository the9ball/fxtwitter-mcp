export const FXTWITTER_API_BASE_URL = "https://api.fxtwitter.com";
export const FXTWITTER_USER_AGENT =
  "fxtwitter-mcp/1.0 (+https://github.com/ogatomo21/fxtwitter-mcp)";
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export type QueryValue = string | number | undefined;
export type QueryParameters = Readonly<Record<string, QueryValue>>;

export interface FxTwitterClientOptions {
  fetcher?: typeof fetch;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

export type FxTwitterResult =
  | {
      ok: true;
      status: number;
      data: unknown;
    }
  | {
      ok: false;
      status?: number;
      message: string;
      data?: unknown;
      retryAfter?: string;
    };

class ResponseTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`FxTwitter API response exceeded the ${maxBytes}-byte limit.`);
    this.name = "ResponseTooLargeError";
  }
}

export function createFxTwitterUrl(
  pathSegments: readonly string[],
  query: QueryParameters = {},
): URL {
  const encodedPath = pathSegments.map((segment) => encodeURIComponent(segment)).join("/");
  const url = new URL(`/${encodedPath}`, FXTWITTER_API_BASE_URL);

  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) {
      url.searchParams.set(name, String(value));
    }
  }

  return url;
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

function getApiCode(data: unknown): number | undefined {
  if (typeof data !== "object" || data === null) {
    return undefined;
  }

  const code = Reflect.get(data, "code");
  return typeof code === "number" ? code : undefined;
}

export async function callFxTwitter(
  pathSegments: readonly string[],
  query: QueryParameters = {},
  options: FxTwitterClientOptions = {},
): Promise<FxTwitterResult> {
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;

  try {
    response = await fetcher(createFxTwitterUrl(pathSegments, query), {
      headers: {
        Accept: "application/json",
        "User-Agent": FXTWITTER_USER_AGENT,
      },
      signal,
    });
  } catch (error) {
    if (signal.aborted) {
      return {
        ok: false,
        message: `FxTwitter API request timed out after ${timeoutMs} ms.`,
      };
    }

    return {
      ok: false,
      message:
        error instanceof Error
          ? `FxTwitter API request failed: ${error.message}`
          : "FxTwitter API request failed.",
    };
  }

  if (response.status === 204) {
    await response.body?.cancel().catch(() => undefined);
    return {
      ok: true,
      status: response.status,
      data: { code: 204, message: "No content" },
    };
  }

  let data: unknown;
  try {
    data = await readJsonWithLimit(response, maxResponseBytes);
  } catch (error) {
    return {
      ok: false,
      status: response.status,
      message:
        error instanceof ResponseTooLargeError
          ? error.message
          : "FxTwitter API returned an invalid JSON response.",
    };
  }

  const apiCode = getApiCode(data);
  if (!response.ok || (apiCode !== undefined && apiCode >= 400)) {
    const codeText = apiCode === undefined ? "" : `, API code ${apiCode}`;
    return {
      ok: false,
      status: response.status,
      message: `FxTwitter API returned an error (HTTP ${response.status}${codeText}).`,
      data,
      retryAfter: response.headers.get("retry-after") ?? undefined,
    };
  }

  return { ok: true, status: response.status, data };
}
