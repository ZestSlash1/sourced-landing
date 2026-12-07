import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const inCalls: { col: string; values: unknown[] }[] = [];
const mockRowsById = new Map<string, Record<string, unknown>>();

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: () => ({
    from: () => ({
      update: () => ({
        in: (col: string, values: unknown[]) => {
          inCalls.push({ col, values });
          return {
            or: async () => ({ error: null, count: values.length }),
            then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
          };
        },
      }),
      select: () => ({
        in: async (col: string, values: unknown[]) => {
          inCalls.push({ col, values });
          const data = (values as string[])
            .map((id) => mockRowsById.get(id))
            .filter((r): r is Record<string, unknown> => Boolean(r));
          return { data, error: null };
        },
      }),
    }),
  }),
}));

import {
  listSignalsByIds,
  markSignalsDrafted,
  persistClusterKeys,
} from "./raw-signals-repository";

function makeSignalRow(id: string) {
  return {
    id,
    source: "github",
    external_id: id,
    url: `https://github.com/org/repo/issues/${id}`,
    title: `Issue ${id}`,
    text: "Something broke",
    author: "user",
    posted_at: "2026-12-01T00:00:00.000Z",
    fetched_at: "2026-12-01T00:00:00.000Z",
    engagement: {},
    classified_as_complaint: true,
    problem_statement: "Something broke",
    domain: "devtools",
    classification_confidence: 0.9,
    classified_at: "2026-12-01T00:00:00.000Z",
    embedding: null,
    embedding_vec: null,
    cluster_key: null,
    drafted_idea_id: null,
    metadata: {},
  };
}

describe("raw-signals-repository ID chunking", () => {
  beforeEach(() => {
    inCalls.length = 0;
    mockRowsById.clear();
  });

  it("chunks persistClusterKeys .in('id', ...) calls to <= 100 IDs per request", async () => {
    const assignments = Array.from({ length: 250 }, (_, i) => ({
      signalId: `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`,
      clusterKey: "00000000-0000-0000-0000-000000000000",
    }));

    const written = await persistClusterKeys(assignments);

    expect(written).toBe(250);
    expect(inCalls.length).toBe(3);
    for (const call of inCalls) {
      expect(call.col).toBe("id");
      expect(call.values.length).toBeLessThanOrEqual(100);
    }
  });

  it("chunks listSignalsByIds .in('id', ...) calls to <= 100 IDs per request", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => {
      const id = `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`;
      mockRowsById.set(id, makeSignalRow(id));
      return id;
    });

    const signals = await listSignalsByIds(ids);

    expect(signals).toHaveLength(250);
    expect(inCalls.length).toBe(3);
    for (const call of inCalls) {
      expect(call.col).toBe("id");
      expect(call.values.length).toBeLessThanOrEqual(100);
    }
  });

  it("chunks markSignalsDrafted .in('id', ...) calls to <= 100 IDs per request", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`);

    await markSignalsDrafted(ids, "idea-123");

    expect(inCalls.length).toBe(3);
    for (const call of inCalls) {
      expect(call.col).toBe("id");
      expect(call.values.length).toBeLessThanOrEqual(100);
    }
  });
});
