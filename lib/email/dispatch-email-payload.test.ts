import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/slatebase/server", () => ({ listSlatebaseSignupEmails: async () => [] }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: () => ({}) }));
vi.mock("@/lib/notify", () => ({ notify: vi.fn() }));
vi.mock("@/lib/track", () => ({ track: vi.fn() }));

import { dispatchEmailPayload } from "./dispatcher";

const payload = { subject: "Weekly digest", html: "<p>hi</p>", text: "hi" };
const saved = { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM };

beforeEach(() => {
  process.env.RESEND_API_KEY = "re_test";
});

afterEach(() => {
  vi.restoreAllMocks();
  if (saved.key === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = saved.key;
  if (saved.from === undefined) delete process.env.EMAIL_FROM;
  else process.env.EMAIL_FROM = saved.from;
});

describe("dispatchEmailPayload", () => {
  it("reports missing_credentials instead of simulating delivery", async () => {
    delete process.env.RESEND_API_KEY;
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const out = await dispatchEmailPayload(payload, { testRecipients: ["a@example.com"] });
    expect(out).toMatchObject({ success: false, error: "missing_credentials", sent: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reports no_recipients when the list is empty or invalid", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const out = await dispatchEmailPayload(payload, { testRecipients: ["not-an-email"] });
    // Invalid test recipients dedupe to [] and fall through to the (mocked, empty) broadcast path.
    expect(out).toMatchObject({ success: false, error: "no_recipients", recipientCount: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("batches by 50, dedupes recipients, and counts accepted vs rejected", async () => {
    process.env.EMAIL_FROM = "Sourced <hi@getsourced.dev>";
    const recipients = Array.from({ length: 120 }, (_, i) => `user${i}@example.com`);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));

    const out = await dispatchEmailPayload(payload, { testRecipients: [...recipients, "USER0@example.com"] });

    expect(fetchSpy).toHaveBeenCalledTimes(3); // 50 + 50 + 20
    expect(out).toMatchObject({ success: true, recipientCount: 120, sent: 70, failed: 50 });

    const firstBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(firstBody).toHaveLength(50);
    expect(firstBody[0]).toMatchObject({ from: "Sourced <hi@getsourced.dev>", subject: "Weekly digest", html: "<p>hi</p>" });
  });

  it("fails (retryable upstream) when every batch is rejected", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("down", { status: 503 }));
    const out = await dispatchEmailPayload(payload, { testRecipients: ["a@example.com"] });
    expect(out).toMatchObject({ success: false, sent: 0, failed: 1, error: "resend_failed_1_recipients" });
  });

  it("dry run sends nothing", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const out = await dispatchEmailPayload(payload, { dryRun: true, testRecipients: ["a@example.com"] });
    expect(out).toMatchObject({ success: true, dryRun: true, recipientCount: 1 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
