import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getReferralCode,
  getReferralBonusUnlocks,
  normalizeReferralCode,
  recordReferralConversion,
} from "./store";

const fromMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: () => ({
    from: (...args: unknown[]) => fromMock(...args),
  }),
}));

describe("getReferralCode", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns a deterministic 8-char lowercase hex code for normalized emails", () => {
    const code1 = getReferralCode("Alice@Example.com");
    const code2 = getReferralCode("  alice@example.com  ");
    const code3 = getReferralCode("bob@example.com");

    expect(code1).toMatch(/^[a-f0-9]{8}$/);
    expect(code1).toBe(code2);
    expect(code1).not.toBe(code3);
  });

  it("incorporates optional REFERRAL_SALT env when set", () => {
    vi.stubEnv("REFERRAL_SALT", "salt-a");
    const codeA = getReferralCode("alice@example.com");

    vi.stubEnv("REFERRAL_SALT", "salt-b");
    const codeB = getReferralCode("alice@example.com");

    expect(codeA).not.toBe(codeB);
    expect(codeA).toMatch(/^[a-f0-9]{8}$/);
    expect(codeB).toMatch(/^[a-f0-9]{8}$/);
  });
});

describe("normalizeReferralCode", () => {
  it("accepts 8-char codes with or without ref_ prefix", () => {
    expect(normalizeReferralCode("A1B2C3D4")).toBe("a1b2c3d4");
    expect(normalizeReferralCode("ref_a1b2c3d4")).toBe("a1b2c3d4");
    expect(normalizeReferralCode("invalid")).toBeNull();
    expect(normalizeReferralCode("")).toBeNull();
  });
});

describe("recordReferralConversion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("skips self-referrals without touching the database", async () => {
    const selfCode = getReferralCode("founder@example.com");
    const result = await recordReferralConversion(selfCode, "Founder@Example.com");

    expect(result).toEqual({ recorded: false, reason: "self_referral" });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("skips invalid referral codes or emails", async () => {
    expect(await recordReferralConversion("bad", "friend@example.com")).toEqual({
      recorded: false,
      reason: "invalid",
    });
    expect(await recordReferralConversion("a1b2c3d4", "not-an-email")).toEqual({
      recorded: false,
      reason: "invalid",
    });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("is idempotent when referredEmail is already recorded", async () => {
    const limitMock = vi.fn().mockResolvedValue({ data: [{ id: "evt-1" }], error: null });
    const containsMock = vi.fn(() => ({ limit: limitMock }));
    const eqMock = vi.fn(() => ({ contains: containsMock }));
    const selectMock = vi.fn(() => ({ eq: eqMock }));
    const insertMock = vi.fn();

    fromMock.mockReturnValue({ select: selectMock, insert: insertMock });

    const referrerCode = getReferralCode("alice@example.com");
    const result = await recordReferralConversion(referrerCode, "friend@example.com");

    expect(result).toEqual({ recorded: false, reason: "duplicate" });
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("inserts a referral_converted event with system:referrals session_id", async () => {
    const limitMock = vi.fn().mockResolvedValue({ data: [], error: null });
    const containsMock = vi.fn(() => ({ limit: limitMock }));
    const eqMock = vi.fn(() => ({ contains: containsMock }));
    const selectMock = vi.fn(() => ({ eq: eqMock }));
    const insertMock = vi.fn().mockResolvedValue({ error: null });

    fromMock.mockReturnValue({ select: selectMock, insert: insertMock });

    const referrerCode = getReferralCode("alice@example.com");
    const result = await recordReferralConversion(`ref_${referrerCode}`, " Friend@Example.com ");

    expect(result).toEqual({ recorded: true });
    expect(insertMock).toHaveBeenCalledWith({
      event_type: "referral_converted",
      session_id: "system:referrals",
      metadata: {
        referrerCode,
        referredEmail: "friend@example.com",
      },
    });
  });
});

describe("getReferralBonusUnlocks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("counts unique referred emails for the referrer's code and caps at 10", async () => {
    const rows = [
      { metadata: { referredEmail: "u1@example.com" } },
      { metadata: { referredEmail: "u1@example.com" } },
      { metadata: { referredEmail: "u2@example.com" } },
      { metadata: { referredEmail: "u3@example.com" } },
      { metadata: { referredEmail: "u4@example.com" } },
      { metadata: { referredEmail: "u5@example.com" } },
      { metadata: { referredEmail: "u6@example.com" } },
      { metadata: { referredEmail: "u7@example.com" } },
      { metadata: { referredEmail: "u8@example.com" } },
      { metadata: { referredEmail: "u9@example.com" } },
      { metadata: { referredEmail: "u10@example.com" } },
      { metadata: { referredEmail: "u11@example.com" } },
    ];
    const containsMock = vi.fn().mockResolvedValue({ data: rows, error: null });
    const eqMock = vi.fn(() => ({ contains: containsMock }));
    const selectMock = vi.fn(() => ({ eq: eqMock }));
    fromMock.mockReturnValue({ select: selectMock });

    const bonus = await getReferralBonusUnlocks("alice@example.com");
    expect(bonus).toBe(10);
  });

  it("fails safe to 0 on database error", async () => {
    const containsMock = vi.fn().mockResolvedValue({ data: null, error: { message: "DB error" } });
    const eqMock = vi.fn(() => ({ contains: containsMock }));
    const selectMock = vi.fn(() => ({ eq: eqMock }));
    fromMock.mockReturnValue({ select: selectMock });

    const bonus = await getReferralBonusUnlocks("alice@example.com");
    expect(bonus).toBe(0);
  });
});
