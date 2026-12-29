import { describe, expect, it } from "vitest";

import { toPostSummary, toQuotedPost } from "../src/post";
import {
  POST_ID,
  QUOTED_POST_ID,
  QUOTED_POST_URL,
  quotedStatus,
  statusPayload,
} from "./fixtures";

function summaryWith(overrides: Record<string, unknown>) {
  const payload = statusPayload(overrides);
  return toPostSummary(POST_ID, payload.status as Record<string, unknown>);
}

describe("quote in get_post summary", () => {
  it("is null when the post does not quote another post", () => {
    expect(summaryWith({}).quote).toBeNull();
    expect(summaryWith({ quote: null }).quote).toBeNull();
  });

  it("returns the quoted post's main fields", () => {
    expect(summaryWith({ quote: quotedStatus() }).quote).toEqual({
      available: true,
      id: QUOTED_POST_ID,
      url: QUOTED_POST_URL,
      text: "Quoted text",
      created_at: "Sun Dec 27 09:00:00 +0000 2026",
      created_timestamp: 1_798_362_000,
      lang: "ja",
      author: { id: "42", name: "Quoted", screen_name: "quoted" },
      possibly_sensitive: false,
      media_count: 1,
      has_quote: false,
    });
  });

  it("keeps an empty quoted text", () => {
    expect(toQuotedPost(quotedStatus({ text: "" }))).toMatchObject({
      available: true,
      text: "",
    });
  });

  it("marks a nested quote without expanding it", () => {
    const quote = toQuotedPost(quotedStatus({ quote: quotedStatus({ id: "2", text: "Deeper" }) }));
    expect(quote).toMatchObject({ available: true, has_quote: true });
    expect(JSON.stringify(quote)).not.toContain("Deeper");
  });

  it.each(["deleted", "suspended", "private", "blocked", "unavailable"])(
    "reports a %s tombstone without its content",
    (reason) => {
      const quote = toQuotedPost({
        type: "tombstone",
        provider: "twitter",
        reason,
        message: "This post is unavailable",
        id: QUOTED_POST_ID,
        url: QUOTED_POST_URL,
      });
      expect(quote).toEqual({ available: false, reason });
    },
  );

  it("maps an unknown tombstone reason to unavailable", () => {
    expect(toQuotedPost({ type: "tombstone", reason: "something-new" })).toEqual({
      available: false,
      reason: "unavailable",
    });
  });

  it.each([
    ["a protected author", quotedStatus({ author: { id: "42", screen_name: "quoted", protected: true } })],
    ["an author without protected", quotedStatus({ author: { id: "42", screen_name: "quoted" } })],
    ["another provider", quotedStatus({ provider: "bluesky" })],
    ["a non-digit ID", quotedStatus({ id: "../trends" })],
    ["a missing text", quotedStatus({ text: undefined })],
    ["a missing URL", quotedStatus({ url: undefined })],
    ["a null URL", quotedStatus({ url: null })],
    ["a numeric URL", quotedStatus({ url: 123 })],
    ["a missing date", quotedStatus({ created_at: undefined })],
    ["a missing timestamp", quotedStatus({ created_timestamp: undefined })],
    ["a missing author ID", quotedStatus({ author: { screen_name: "quoted", protected: false } })],
    ["an unknown type", quotedStatus({ type: "article" })],
    ["a string", "not an object"],
    ["an array", [quotedStatus()]],
  ])("reports %s as unavailable without its content", (_name, quote) => {
    const result = toQuotedPost(quote);
    expect(result).toEqual({ available: false, reason: "unavailable" });
  });

  it.each([
    ["a non-https URL", "http://x.com/quoted/status/1111111111111111111"],
    ["another host", "https://evil.example/quoted/status/1111111111111111111"],
    ["a different post ID", "https://x.com/quoted/status/222"],
    ["an extra path", `${QUOTED_POST_URL}/photo/1`],
  ])("drops %s from the quoted post", (_name, url) => {
    expect(toQuotedPost(quotedStatus({ url }))).toMatchObject({ available: true, url: null });
  });

  it("drops the query and fragment from the quoted post URL", () => {
    expect(toQuotedPost(quotedStatus({ url: `${QUOTED_POST_URL}?s=20#frag` }))).toMatchObject({
      url: QUOTED_POST_URL,
    });
  });
});
