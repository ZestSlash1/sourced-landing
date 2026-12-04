"use client";

const STORAGE_KEY = "sourced_ref";
const REF_PATTERN = /^(?:ref_)?([a-z0-9]{8})$/i;

function normalizeClientRef(raw: string | null): string | null {
  if (!raw) return null;
  const match = raw.trim().match(REF_PATTERN);
  return match ? match[1].toLowerCase() : null;
}

/** Captures `?ref=<code>` from the current URL into localStorage if valid. */
export function captureReferralCodeFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const param = new URLSearchParams(window.location.search).get("ref");
    const code = normalizeClientRef(param);
    if (code) {
      window.localStorage.setItem(STORAGE_KEY, code);
      return code;
    }
    return normalizeClientRef(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

/** Returns any referral code from the current URL or localStorage. */
export function getStoredReferralCode(): string | null {
  return captureReferralCodeFromLocation();
}
