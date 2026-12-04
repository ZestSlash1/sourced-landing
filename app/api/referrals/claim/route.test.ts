import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

vi.mock("server-only", () => ({}));

const recordReferralConversionMock = vi.fn();

vi.mock("@/lib/referrals/store", async () => {
  const actual = await vi.importActual<typeof import("@/lib/referrals/store")>("@/lib/referrals/store");
  return {
    ...actual,
    recordReferralConversion: (...args: unknown[]) => recordReferralConversionMock(...args),
  };
});

describe("POST /api/referrals/claim", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function makeRequest(body: unknown) {
    return new Request("https://localhost/api/referrals/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.1" },
      body: JSON.stringify(body),
    });
  }

  it("rejects invalid referrerCode or email with 400", async () => {
    const res1 = await POST(makeRequest({ referrerCode: "bad", email: "a@b.com" }));
    expect(res1.status).toBe(400);

    const res2 = await POST(makeRequest({ referrerCode: "a1b2c3d4", email: "invalid" }));
    expect(res2.status).toBe(400);
  });

  it("rejects self-referral with 400", async () => {
    recordReferralConversionMock.mockResolvedValue({ recorded: false, reason: "self_referral" });
    const res = await POST(makeRequest({ referrerCode: "a1b2c3d4", email: "self@example.com" }));
    expect(res.status).toBe(400);
  });

  it("records valid referral conversion and returns 200", async () => {
    recordReferralConversionMock.mockResolvedValue({ recorded: true });
    const res = await POST(makeRequest({ referrerCode: "ref_a1b2c3d4", email: "Friend@Example.com" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ ok: true, recorded: true, duplicate: false });
    expect(recordReferralConversionMock).toHaveBeenCalledWith("a1b2c3d4", "friend@example.com");
  });
});
