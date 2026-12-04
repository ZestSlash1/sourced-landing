import { afterEach, describe, expect, it, vi } from "vitest";
import { generateDraftViaOllama } from "./ollama";

describe("generateDraftViaOllama", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.OLLAMA_DRAFT_NUM_CTX;
  });

  it("sets num_ctx >= 16384 in options so long draft prompts do not 400 on default 4k context", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ response: '{"title":"Test"}' }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await generateDraftViaOllama("long prompt", "http://localhost:11434");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      options?: { num_ctx?: number; num_predict?: number };
    };
    expect(body.options?.num_ctx).toBeGreaterThanOrEqual(16384);
  });
});
