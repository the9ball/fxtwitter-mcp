import { describe, expect, it } from "vitest";

import { parsePostUrl } from "../src/post-url";

describe("parsePostUrl", () => {
  it.each([
    ["https://x.com/example/status/1234567890", "1234567890"],
    ["https://twitter.com/example/status/1234567890", "1234567890"],
    ["https://www.x.com/Example_1/status/1234567890/", "1234567890"],
    ["https://mobile.twitter.com/example/status/1234567890", "1234567890"],
    ["  https://X.COM/example/status/1234567890  ", "1234567890"],
    ["https://x.com/example/status/1234567890?s=20&t=abc", "1234567890"],
    ["https://x.com/example/status/1234567890#fragment", "1234567890"],
  ])("extracts the ID from %s", (input, id) => {
    expect(parsePostUrl(input)).toEqual({ ok: true, id });
  });

  it.each([
    ["http://x.com/example/status/1234567890"],
    ["https://user@x.com/example/status/1234567890"],
    ["https://user:pass@x.com/example/status/1234567890"],
    ["https://x.com:443/example/status/1234567890"],
    ["https://x.com:8443/example/status/1234567890"],
    ["https://example.com/example/status/1234567890"],
    ["https://x.com.evil.example/example/status/1234567890"],
    ["https://x.com/example/status/1234567890/photo/1"],
    ["https://x.com/example/status/1234567890/extra"],
    ["https://x.com/example/status/12345abc"],
    ["https://x.com/example/status/１２３４５"],
    ["https://x.com/example/status/12345678901234567890"],
    ["https://x.com/example"],
    ["https://x.com/a/b/status/1234567890"],
    ["https://x.com/example/status/1234567890%2F"],
    ["1234567890"],
    [""],
  ])("rejects %s", (input) => {
    expect(parsePostUrl(input).ok).toBe(false);
  });
});
