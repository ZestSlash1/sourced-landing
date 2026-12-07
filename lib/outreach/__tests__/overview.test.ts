import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/agents/telegram-reporter", () => ({ sendTelegramMessage: vi.fn() }));
vi.mock("../config", () => ({
  getOutreachConfig: vi.fn(),
  getOutreachRuntime: vi.fn(),
  getOutreachWeights: vi.fn(),
  listOutreachActivity: vi.fn(),
  saveOutreachWeights: vi.fn(),
}));
vi.mock("../queue-repository", () => ({
  getQueueCounts: vi.fn(),
  listPublishedSince: vi.fn(),
  listQueue: vi.fn(),
}));

import { buildChannelStats, toQueueRowView } from "../overview";
import type { OutreachQueueItem } from "../types";

function item(over: Partial<OutreachQueueItem>): OutreachQueueItem {
  return {
    id: "q1",
    ideaDropId: "d1",
    campaignType: "drop_drip",
    channel: "postiz_x",
    format: "single",
    hookStyle: "story",
    payload: { text: "hello world", utmUrl: "https://x?utm_content=story" },
    scheduledAt: "2026-12-08T13:00:00.000Z",
    status: "queued",
    attempts: 0,
    maxAttempts: 3,
    lastError: null,
    externalPostId: null,
    externalUrl: null,
    dedupeKey: "k",
    publishedAt: null,
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
    ...over,
  };
}

describe("toQueueRowView", () => {
  it("previews single posts, threads and articles without shipping whole payloads", () => {
    expect(toQueueRowView(item({})).preview).toBe("hello world");

    const thread = toQueueRowView(item({ format: "thread", payload: { threadParts: ["one", "two", "three"], utmUrl: "u" } }));
    expect(thread.preview).toBe("3-part thread: one");

    const article = toQueueRowView(
      item({ channel: "devto", format: "article", payload: { title: "T", markdownBody: "x".repeat(50_000), utmUrl: "u" } }),
    );
    expect(article.preview).toBe("T");
    expect(JSON.stringify(article).length).toBeLessThan(1000);
  });

  it("truncates long previews and surfaces the urgent flag and label", () => {
    const row = toQueueRowView(item({ payload: { text: "y".repeat(400), utmUrl: "u", urgent: true, label: "Invoice Chaser" } }));
    expect(row.preview.length).toBeLessThanOrEqual(140);
    expect(row.preview.endsWith("…")).toBe(true);
    expect(row.urgent).toBe(true);
    expect(row.label).toBe("Invoice Chaser");
  });
});

describe("buildChannelStats", () => {
  it("counts posts per channel plus unique visiting sessions by utm_source", () => {
    const published = [item({ channel: "postiz_x" }), item({ channel: "postiz_x" }), item({ channel: "bluesky" })];
    const problems = [item({ channel: "devto", status: "failed" }), item({ channel: "devto", status: "skipped" }), item({ channel: "bluesky", status: "skipped" })];
    const views = [
      { sessionId: "a", utmSource: "x" },
      { sessionId: "a", utmSource: "x" },
      { sessionId: "b", utmSource: "x" },
      { sessionId: "c", utmSource: "bluesky" },
      { sessionId: "d", utmSource: "newsletter" },
      { sessionId: "e", utmSource: null },
    ];
    const stats = buildChannelStats(published, problems, views);
    const by = Object.fromEntries(stats.map((s) => [s.channel, s]));
    expect(by.postiz_x).toMatchObject({ published: 2, visits: 2 });
    expect(by.bluesky).toMatchObject({ published: 1, skipped: 1, visits: 1 });
    expect(by.devto).toMatchObject({ failed: 1, skipped: 1, visits: 0 });
    expect(stats).toHaveLength(5);
  });
});
