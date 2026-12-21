import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanError } from "../src/worker/chatgpt";
import { checkGeminiKey, geminiGenerate } from "../src/worker/gemini";

afterEach(() => vi.unstubAllGlobals());

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Gemini bill reading", () => {
  it("sends the photo inline, keeps the key out of the URL, and skips thought parts", async () => {
    const fetchMock = vi.fn(async () => reply(200, { candidates: [{ content: { parts: [{ text: "thinking…", thought: true }, { text: '{"items":[]}' }] } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const text = await geminiGenerate({
      key: "AIzaTESTKEY", model: "gemini-flash-latest", instructions: "Read the bill.",
      content: [{ type: "input_text", text: "orders: []" }, { type: "input_image", image_url: "data:image/jpeg;base64,QUJD" }],
    });
    expect(text).toBe('{"items":[]}');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent");
    expect(url).not.toContain("AIza");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("AIzaTESTKEY");
    const body = JSON.parse(String(init.body));
    expect(body.systemInstruction.parts[0].text).toBe("Read the bill.");
    expect(body.contents[0].parts[1]).toEqual({ inlineData: { mimeType: "image/jpeg", data: "QUJD" } });
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" });
  });

  it("maps quota and bad-key errors to messages the user can act on", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(429, { error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" } })));
    await expect(geminiGenerate({ key: "k", model: "m", instructions: "", content: [] })).rejects.toMatchObject({ kind: "usage_limit" });

    const onSignedOut = vi.fn(async () => {});
    vi.stubGlobal("fetch", vi.fn(async () => reply(400, { error: { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } })));
    await expect(geminiGenerate({ key: "k", model: "m", instructions: "", content: [], onSignedOut })).rejects.toBeInstanceOf(PlanError);
    expect(onSignedOut).toHaveBeenCalled();
  });

  it("checks keys without putting them in the URL", async () => {
    const fetchMock = vi.fn(async () => reply(200, { models: [] }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await checkGeminiKey("AIzaGOOD")).toBe("ok");
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).not.toContain("AIza");
    vi.stubGlobal("fetch", vi.fn(async () => reply(400, {})));
    expect(await checkGeminiKey("AIzaBAD")).toBe("invalid");
  });
});
