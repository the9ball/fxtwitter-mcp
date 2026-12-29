export const ALLOWED_POST_HOSTS: ReadonlySet<string> = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
]);

export const MAX_POST_URL_LENGTH = 2048;

export type ParsePostUrlResult = { ok: true; id: string } | { ok: false; message: string };

const AUTHORITY_PATTERN = /^https:\/\/([^/?#]*)/i;
// /{screen_name}/status/{id} with an optional trailing slash. Only ASCII digits are accepted.
const POST_PATH_PATTERN = /^\/[A-Za-z0-9_]{1,15}\/status\/([0-9]{1,19})\/?$/;

/**
 * Extract the numeric post ID from a standard HTTPS x.com / twitter.com post URL.
 *
 * Rejects user info, explicit ports, other hosts and any extra path. The query string and
 * fragment are ignored and never forwarded upstream.
 */
export function parsePostUrl(input: string): ParsePostUrlResult {
  const value = input.trim();
  if (value.length === 0 || value.length > MAX_POST_URL_LENGTH) {
    return { ok: false, message: "url must be a non-empty post URL." };
  }

  // The URL parser drops a default port (":443"), so check the raw authority for ":" and "@".
  const authority = AUTHORITY_PATTERN.exec(value)?.[1];
  if (authority === undefined) {
    return { ok: false, message: "url must start with https://." };
  }
  if (authority.includes("@")) {
    return { ok: false, message: "url must not contain user information." };
  }
  if (authority.includes(":")) {
    return { ok: false, message: "url must not contain an explicit port." };
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, message: "url is not a valid URL." };
  }

  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") {
    return { ok: false, message: "url must be a plain https URL." };
  }
  if (!ALLOWED_POST_HOSTS.has(url.hostname)) {
    return { ok: false, message: "url must be an x.com or twitter.com post URL." };
  }

  const id = POST_PATH_PATTERN.exec(url.pathname)?.[1];
  if (id === undefined) {
    return {
      ok: false,
      message: "url must be a standard post URL such as https://x.com/{user}/status/{id}.",
    };
  }

  return { ok: true, id };
}
