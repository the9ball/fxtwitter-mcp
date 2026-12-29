export const ALLOWED_POST_HOSTS: ReadonlySet<string> = new Set(["x.com", "twitter.com"]);

export const MAX_POST_URL_LENGTH = 2048;

export type ParsePostUrlResult = { ok: true; id: string } | { ok: false; message: string };

/**
 * The raw input must already be in standard form before any URL normalization:
 * `https://{host}/{screen_name}/status/{id}`, an optional trailing slash, then an optional
 * query or fragment. This rejects user info, explicit ports (including ":443"), dot
 * segments, repeated slashes, percent-encoded paths and any extra path segment.
 */
const RAW_POST_URL_PATTERN =
  /^https:\/\/([A-Za-z.]+)\/[A-Za-z0-9_]{1,15}\/status\/([0-9]{1,19})\/?(?:[?#][\x21-\x7E]*)?$/;

/**
 * Extract the numeric post ID from a standard HTTPS x.com / twitter.com post URL.
 * The query string and fragment are ignored and never forwarded upstream.
 */
export function parsePostUrl(input: string): ParsePostUrlResult {
  const value = input.trim();
  if (value.length === 0 || value.length > MAX_POST_URL_LENGTH) {
    return { ok: false, message: "url must be a non-empty post URL." };
  }

  const match = RAW_POST_URL_PATTERN.exec(value);
  const rawHost = match?.[1]?.toLowerCase();
  const id = match?.[2];
  if (rawHost === undefined || id === undefined || !ALLOWED_POST_HOSTS.has(rawHost)) {
    return {
      ok: false,
      message:
        "url must be a standard post URL such as https://x.com/{user}/status/{id} on x.com or twitter.com.",
    };
  }

  // Cross-check with the URL parser so that the raw check and the parsed URL agree.
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, message: "url is not a valid URL." };
  }
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== "" ||
    url.hostname !== rawHost
  ) {
    return { ok: false, message: "url must be a plain https URL." };
  }

  return { ok: true, id };
}
