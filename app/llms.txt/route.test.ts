import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const listPublishedIdeasMock = vi.fn();

vi.mock("@/lib/idea-drops/repository", () => ({
  listPublishedIdeas: () => listPublishedIdeasMock(),
}));

import { GET, revalidate } from "./route";

describe("/llms.txt", () => {
  it("uses ISR revalidate = 3600 and lists published drops with title, demand, category, and summary", async () => {
    expect(revalidate).toBe(3600);
    listPublishedIdeasMock.mockResolvedValue([
      {
        id: "id-1",
        slug: "stripe-payout-reconciler",
        title: "Stripe Payout Reconciler",
        category: "Fintech",
        demandScore: 88,
        problem: { summary: "Founders struggle to match batched Stripe payouts to invoices.\nNeeds automation.", whoFeelsIt: "SaaS founders" },
      },
    ]);

    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/plain");
    const body = await res.text();
    expect(body).toContain("[Stripe Payout Reconciler](https://www.getsourced.dev/feed/stripe-payout-reconciler)");
    expect(body).toContain("Fintech, Demand 88/100");
    expect(body).toContain("Founders struggle to match batched Stripe payouts to invoices. Needs automation.");
    expect(body).toContain("https://www.getsourced.dev/build-with/cursor");
  });

  it("falls back gracefully to static header when DB is unavailable", async () => {
    listPublishedIdeasMock.mockRejectedValue(new Error("Missing Supabase env"));

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("# Sourced");
    expect(body).toContain("https://www.getsourced.dev/feed");
    expect(body).not.toContain("Published build briefs");
  });
});
