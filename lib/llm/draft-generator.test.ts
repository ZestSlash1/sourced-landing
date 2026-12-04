import { afterEach, describe, expect, it, vi } from "vitest";
import { generateDraft } from "./draft-generator";

describe("generateDraft", () => {
  const origEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...origEnv };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("falls back to secondary OmniRoute models before Ollama/OpenRouter when primary OmniRoute model returns 503", async () => {
    process.env.OMNIROUTE_URL = "http://localhost:20128";
    process.env.OMNIROUTE_DRAFT_MODEL = "coding";
    delete process.env.OMNIROUTE_DRAFT_FALLBACK_MODELS;
    delete process.env.OLLAMA_URL;
    delete process.env.OPENROUTER_API_KEY;

    const requestedModels: string[] = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
      requestedModels.push(body.model ?? "");
      if (body.model === "coding") {
        return new Response(JSON.stringify({ error: { message: "503 high demand" } }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          model: body.model,
          choices: [{ message: { content: '{"title":"Ok"}' } }],
          usage: { total_tokens: 42 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await generateDraft("Draft a micro-SaaS brief");

    expect(result.provider).toBe("omniroute");
    expect(result.model).toBe("gemini/gemini-3-flash-preview");
    expect(result.fellBack).toBe(false);
    expect(requestedModels).toEqual(["coding", "gemini/gemini-3-flash-preview"]);
  });
});
