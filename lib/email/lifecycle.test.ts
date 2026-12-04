import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendQuotaExhaustedEmail, sendWelcomeEmail } from "./lifecycle";

const fromMock = vi.fn();
const listPublishedIdeasMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: () => ({
    from: (...args: unknown[]) => fromMock(...args),
  }),
}));

vi.mock("@/lib/idea-drops/repository", () => ({
  listPublishedIdeas: () => listPublishedIdeasMock(),
}));

describe("sendWelcomeEmail", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("no-ops gracefully when RESEND_API_KEY is unset", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const res = await sendWelcomeEmail("dev@example.com");
    expect(res).toEqual({ sent: false, skipped: "no_api_key" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends welcome email with best current free drop via Resend", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_123");
    listPublishedIdeasMock.mockResolvedValue([
      {
        id: "id-1",
        slug: "invoice-reconciler",
        title: "Automated Invoice Reconciler",
        category: "FinOps",
        demandScore: 91,
        tier: "free",
        problem: { summary: "Manual CSV matching takes hours.", whoFeelsIt: "Bookkeepers" },
        agentPrompts: {
          claudeCode: "Build a CSV invoice reconciler with Next.js and Postgres.",
          cursorWindsurf: "Cursor prompt",
          v0Bolt: "v0 prompt",
        },
      },
    ]);
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "email_1" }), { status: 200 }));

    const res = await sendWelcomeEmail("Dev@Example.com");

    expect(res).toEqual({ sent: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    const payload = JSON.parse(init.body as string) as { to: string; subject: string; html: string; text: string };
    expect(payload.to).toBe("dev@example.com");
    expect(payload.html).toContain("Automated Invoice Reconciler");
    expect(payload.html).toContain("invoice-reconciler");
  });
});

describe("sendQuotaExhaustedEmail", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("no-ops gracefully when RESEND_API_KEY is unset", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const res = await sendQuotaExhaustedEmail("dev@example.com", "my-drop");
    expect(res).toEqual({ sent: false, skipped: "no_api_key" });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("skips sending if a quota_email_sent event exists within the last 14 days", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_123");

    const limitMock = vi.fn().mockResolvedValue({ data: [{ id: "evt_recent" }], error: null });
    const gteMock = vi.fn(() => ({ limit: limitMock }));
    const containsMock = vi.fn(() => ({ gte: gteMock }));
    const eqMock = vi.fn(() => ({ contains: containsMock }));
    const selectMock = vi.fn(() => ({ eq: eqMock }));
    fromMock.mockReturnValue({ select: selectMock });

    const res = await sendQuotaExhaustedEmail("dev@example.com", "my-drop");

    expect(res).toEqual({ sent: false, skipped: "throttled" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends quota email and records quota_email_sent event when not throttled", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_123");

    const limitMock = vi.fn().mockResolvedValue({ data: [], error: null });
    const gteMock = vi.fn(() => ({ limit: limitMock }));
    const containsMock = vi.fn(() => ({ gte: gteMock }));
    const eqMock = vi.fn(() => ({ contains: containsMock }));
    const selectMock = vi.fn(() => ({ eq: eqMock }));
    const insertMock = vi.fn().mockResolvedValue({ error: null });
    fromMock.mockReturnValue({ select: selectMock, insert: insertMock });

    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "email_2" }), { status: 200 }));

    const res = await sendQuotaExhaustedEmail("Dev@Example.com", "my-drop");

    expect(res).toEqual({ sent: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(insertMock).toHaveBeenCalledWith({
      event_type: "quota_email_sent",
      session_id: "system:lifecycle",
      metadata: { email: "dev@example.com", slug: "my-drop" },
    });
  });
});
