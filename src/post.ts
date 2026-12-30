import { isRecord, type FxStatus } from "./fxtwitter";
import { parsePostUrl } from "./post-url";

export const AVAILABILITY_NOTICE =
  "A successful fetch does not guarantee the post is still public. If the post turns out to be private, deleted or restricted, do not use it.";

function pickString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function pickNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Keep only https URLs so that the result never points at another scheme. */
function pickHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

function mediaItems(status: FxStatus): unknown[] {
  const media = status.media;
  if (!isRecord(media)) {
    return [];
  }
  if (Array.isArray(media.all)) {
    return media.all;
  }
  const photos = Array.isArray(media.photos) ? media.photos : [];
  const videos = Array.isArray(media.videos) ? media.videos : [];
  return [...photos, ...videos];
}

export interface PostSummary {
  id: string;
  url: string | null;
  text: string | null;
  created_at: string | null;
  created_timestamp: number | null;
  lang: string | null;
  author: { id: string | null; name: string | null; screen_name: string | null };
  replying_to: { screen_name: string | null; status: string | null } | null;
  counts: {
    replies: number | null;
    reposts: number | null;
    quotes: number | null;
    likes: number | null;
    bookmarks: number | null;
    views: number | null;
  };
  possibly_sensitive: boolean | null;
  media_count: number;
  /** `null` when the post does not quote another post. */
  quote: QuotedPost | null;
  notice: string;
}

export const QUOTE_UNAVAILABLE_REASONS = [
  "deleted",
  "suspended",
  "private",
  "blocked",
  "unavailable",
] as const;
export type QuoteUnavailableReason = (typeof QUOTE_UNAVAILABLE_REASONS)[number];

export type QuotedPost =
  | {
      available: true;
      id: string;
      /** A standard x.com / twitter.com post URL that get_post and get_post_media accept. */
      url: string | null;
      text: string;
      created_at: string;
      created_timestamp: number;
      lang: string | null;
      author: { id: string; name: string | null; screen_name: string };
      possibly_sensitive: boolean | null;
      media_count: number;
    }
  | { available: false; reason: QuoteUnavailableReason };

/** Map a tombstone's reason onto the known list, treating any other value as "unavailable". */
function unavailableReason(value: unknown): QuoteUnavailableReason {
  return QUOTE_UNAVAILABLE_REASONS.find((reason) => reason === value) ?? "unavailable";
}

/**
 * Summarize the quoted post with the same checks as the main post: a status from X with
 * a digit-only ID, a public author and the required fields (text, URL, dates, author ID
 * and screen name). Anything else, including a
 * tombstone, is reported as unavailable without any of its content. A post that the quoted
 * post quotes in turn is never expanded or reported: FxTwitter can leave it out of this response.
 */
export function toQuotedPost(quote: unknown): QuotedPost | null {
  if (quote === undefined || quote === null) {
    return null;
  }
  if (!isRecord(quote)) {
    return { available: false, reason: "unavailable" };
  }
  if (quote.type === "tombstone") {
    return { available: false, reason: unavailableReason(quote.reason) };
  }

  const author = quote.author;
  if (
    quote.type !== "status" ||
    quote.provider !== "twitter" ||
    typeof quote.id !== "string" ||
    !/^[0-9]{1,19}$/.test(quote.id) ||
    !isRecord(author) ||
    author.protected !== false ||
    typeof quote.text !== "string" ||
    typeof quote.url !== "string" ||
    typeof quote.created_at !== "string" ||
    typeof quote.created_timestamp !== "number" ||
    !Number.isFinite(quote.created_timestamp) ||
    typeof author.id !== "string" ||
    typeof author.screen_name !== "string"
  ) {
    return { available: false, reason: "unavailable" };
  }

  // Only pass on a URL that the tools accept and that points at the same post, without
  // its query or fragment.
  let url: string | null = null;
  const parsed = parsePostUrl(quote.url);
  if (parsed.ok && parsed.id === quote.id) {
    const standard = new URL(quote.url.trim());
    standard.search = "";
    standard.hash = "";
    url = standard.toString();
  }

  return {
    available: true,
    id: quote.id,
    url,
    text: quote.text,
    created_at: quote.created_at,
    created_timestamp: quote.created_timestamp,
    lang: pickString(quote.lang),
    author: {
      id: author.id,
      name: pickString(author.name),
      screen_name: author.screen_name,
    },
    possibly_sensitive:
      typeof quote.possibly_sensitive === "boolean" ? quote.possibly_sensitive : null,
    media_count: mediaItems(quote).length,
  };
}

export function toPostSummary(id: string, status: FxStatus): PostSummary {
  const author = isRecord(status.author) ? status.author : {};
  const replyingTo = isRecord(status.replying_to) ? status.replying_to : null;

  return {
    id,
    url: pickHttpsUrl(status.url),
    text: pickString(status.text),
    created_at: pickString(status.created_at),
    created_timestamp: pickNumber(status.created_timestamp),
    lang: pickString(status.lang),
    author: {
      id: pickString(author.id),
      name: pickString(author.name),
      screen_name: pickString(author.screen_name),
    },
    replying_to:
      replyingTo === null
        ? null
        : {
            screen_name: pickString(replyingTo.screen_name),
            status: pickString(replyingTo.status),
          },
    counts: {
      replies: pickNumber(status.replies),
      reposts: pickNumber(status.reposts),
      quotes: pickNumber(status.quotes),
      likes: pickNumber(status.likes),
      bookmarks: pickNumber(status.bookmarks),
      views: pickNumber(status.views),
    },
    possibly_sensitive:
      typeof status.possibly_sensitive === "boolean" ? status.possibly_sensitive : null,
    media_count: mediaItems(status).length,
    quote: toQuotedPost(status.quote),
    notice: AVAILABILITY_NOTICE,
  };
}

export interface MediaItem {
  type: "photo" | "video" | "gif";
  url: string | null;
  thumbnail_url: string | null;
  width: number | null;
  height: number | null;
  alt_text: string | null;
  duration: number | null;
}

export interface PostMedia {
  id: string;
  url: string | null;
  media: MediaItem[];
  notice: string;
}

export const MEDIA_NOTICE =
  "Media files were not downloaded. Images, videos and GIFs are returned as URLs only.";

export function toPostMedia(id: string, status: FxStatus): PostMedia {
  const media: MediaItem[] = [];
  for (const item of mediaItems(status)) {
    if (!isRecord(item)) {
      continue;
    }
    const type = item.type;
    if (type !== "photo" && type !== "video" && type !== "gif") {
      continue;
    }
    media.push({
      type,
      url: pickHttpsUrl(item.url),
      thumbnail_url: pickHttpsUrl(item.thumbnail_url),
      width: pickNumber(item.width),
      height: pickNumber(item.height),
      alt_text: pickString(item.altText),
      duration: pickNumber(item.duration),
    });
  }

  return {
    id,
    url: pickHttpsUrl(status.url),
    media,
    notice: `${MEDIA_NOTICE} ${AVAILABILITY_NOTICE}`,
  };
}
