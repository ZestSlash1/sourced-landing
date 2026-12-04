import { describe, expect, it } from "vitest";
import {
  ALLOWED_PM2_APPS,
  CONTROLLABLE_SYSTEMD_UNITS,
  createEmptyTelemetry,
  isOracleOnline,
  isValidContainerName,
  isValidModelName,
  ORACLE_ONLINE_TTL_MS,
} from "./types";

describe("oracle types & validation", () => {
  it("validates container and model names strictly against shell injection", () => {
    expect(isValidContainerName("n8n")).toBe(true);
    expect(isValidContainerName("supabase-sourced-db")).toBe(true);
    expect(isValidContainerName("n8n; rm -rf /")).toBe(false);
    expect(isValidContainerName("../etc")).toBe(false);
    expect(isValidContainerName("")).toBe(false);

    expect(isValidModelName("nomic-embed-text:latest")).toBe(true);
    expect(isValidModelName("gemma3:4b")).toBe(true);
    expect(isValidModelName("gemma3:4b && whoami")).toBe(false);
  });

  it("restricts controllable systemd units and PM2 apps", () => {
    expect(CONTROLLABLE_SYSTEMD_UNITS.has("ollama.service")).toBe(true);
    expect(CONTROLLABLE_SYSTEMD_UNITS.has("hidden-ledger-bot.service")).toBe(true);
    expect(CONTROLLABLE_SYSTEMD_UNITS.has("ssh.service")).toBe(false);
    expect(CONTROLLABLE_SYSTEMD_UNITS.has("docker.service")).toBe(false);
    expect(ALLOWED_PM2_APPS.has("sourced-falcon-worker")).toBe(true);
  });

  it("computes online status from telemetry timestamp TTL", () => {
    const now = Date.parse("2026-12-04T03:00:00.000Z");
    expect(isOracleOnline(null, now)).toBe(false);
    expect(isOracleOnline(new Date(now - 30_000).toISOString(), now)).toBe(true);
    expect(isOracleOnline(new Date(now - ORACLE_ONLINE_TTL_MS - 1).toISOString(), now)).toBe(false);
    expect(createEmptyTelemetry().host).toBe("zebi-sg-01");
  });
});
