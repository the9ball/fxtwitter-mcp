export const POST_ID = "1234567890123456789";
export const POST_URL = `https://x.com/example/status/${POST_ID}`;

/** A rate limiter that always allows the call, for tests that are not about rate limiting. */
export const allowAllRateLimiter = {
  limit: async (_options: { key: string }) => ({ success: true }),
};

export function statusPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    code: 200,
    status: {
      type: "status",
      id: POST_ID,
      url: POST_URL,
      text: "Hello world",
      created_at: "Mon Dec 28 12:00:00 +0000 2026",
      created_timestamp: 1_798_459_200,
      lang: "en",
      provider: "twitter",
      possibly_sensitive: false,
      replies: 1,
      reposts: 2,
      quotes: 3,
      likes: 4,
      bookmarks: 5,
      views: 6,
      author: {
        type: "profile",
        id: "783214",
        name: "Example",
        screen_name: "example",
        protected: false,
      },
      media: {
        all: [
          {
            id: "1",
            type: "photo",
            url: "https://pbs.twimg.com/media/photo.jpg",
            width: 1200,
            height: 800,
            altText: "A photo",
          },
          {
            id: "2",
            type: "video",
            url: "https://video.twimg.com/video.mp4",
            thumbnail_url: "https://pbs.twimg.com/thumb.jpg",
            width: 1280,
            height: 720,
            duration: 12.5,
            formats: [{ container: "mp4", url: "https://video.twimg.com/video.mp4" }],
          },
          {
            id: "3",
            type: "gif",
            url: "https://video.twimg.com/gif.mp4",
            thumbnail_url: "https://pbs.twimg.com/gif.jpg",
            width: 480,
            height: 270,
          },
        ],
      },
      ...overrides,
    },
  };
}

export function tombstonePayload(): Record<string, unknown> {
  return {
    code: 200,
    status: {
      type: "tombstone",
      provider: "twitter",
      reason: "deleted",
      message: "This post was deleted",
      id: POST_ID,
    },
  };
}
