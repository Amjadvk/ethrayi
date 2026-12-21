// Bill reading with the user's own Gemini API key. Same instructions and output format as the
// ChatGPT/OpenAI path (scanPrompt.ts); only the transport differs. The key goes in a header, never
// in the URL, so it can't end up in logs.

import { PlanError, type InputContent } from "./chatgpt";

export const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta";
/** A scan that hasn't answered by now isn't going to; say so instead of spinning forever. */
export const PROVIDER_TIMEOUT_MS = 75_000;

export function geminiError(status: number, body: any): PlanError {
  const reason: string | undefined = body?.error?.details?.find?.((d: any) => d?.reason)?.reason ?? body?.error?.status;
  const message: string | undefined = body?.error?.message;
  if (reason === "API_KEY_INVALID" || status === 401 || status === 403 && /api key/i.test(message ?? "")) {
    return new PlanError("signed_out", "Google no longer accepts this Gemini API key. Sign in again with a valid one.");
  }
  if (status === 429 || reason === "RESOURCE_EXHAUSTED") {
    return new PlanError("usage_limit", "This Gemini key has hit its rate or quota limit. Wait a minute and try again, or raise the limit in Google AI Studio.");
  }
  if (status === 503 || status === 500) return new PlanError("unavailable", "Reading bills is temporarily unavailable. Try again in a moment.");
  return new PlanError("other", message ? `${message} (HTTP ${status})` : `The request failed (HTTP ${status}). Try again.`);
}

/** True when Google accepts the key. */
export async function checkGeminiKey(key: string): Promise<"ok" | "invalid" | "error"> {
  const response = await fetch(`${GEMINI_API}/models?pageSize=1`, { headers: { "x-goog-api-key": key } });
  if (response.ok) return "ok";
  return response.status === 400 || response.status === 401 || response.status === 403 ? "invalid" : "error";
}

export async function geminiGenerate(options: { key: string; model: string; instructions: string; content: InputContent[]; onSignedOut?: () => Promise<void> }): Promise<string> {
  const parts = options.content.map((part) => {
    if (part.type === "input_text") return { text: part.text };
    if (part.type === "input_audio") return { inlineData: { mimeType: "audio/wav", data: part.data } };
    const match = part.image_url.match(/^data:(image\/[a-z]+);base64,(.*)$/);
    if (!match) throw new PlanError("other", "That photo couldn't be sent. Try again.");
    return { inlineData: { mimeType: match[1], data: match[2] } };
  });
  const body = {
    systemInstruction: { parts: [{ text: options.instructions }] },
    contents: [{ role: "user", parts }],
    // Reading a bill is transcription, not hard reasoning: low thinking answers in seconds where the
    // default (medium) could take a minute on a full-resolution photo.
    generationConfig: { responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "low" } } as Record<string, unknown>,
  };

  let delay = 1000;
  for (let attempt = 0; ; attempt++) {
    const started = Date.now();
    let response: Response;
    try {
      response = await fetch(`${GEMINI_API}/models/${encodeURIComponent(options.model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": options.key, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
    } catch (error) {
      console.log(JSON.stringify({ provider: "gemini", model: options.model, outcome: "timeout_or_network", ms: Date.now() - started }));
      throw new PlanError("other", (error as Error)?.name === "TimeoutError"
        ? "Reading the bill took too long. Try again — a closer, flatter photo reads faster."
        : "Couldn't reach Google. Check your connection and try again.");
    }
    const json = (await response.json().catch(() => ({}))) as any;
    console.log(JSON.stringify({ provider: "gemini", model: options.model, status: response.status, ms: Date.now() - started, finish: json?.candidates?.[0]?.finishReason ?? null }));
    if (!response.ok) {
      // A model that doesn't take a thinking level: ask once more with the model's own default.
      if (response.status === 400 && body.generationConfig.thinkingConfig && /thinking/i.test(JSON.stringify(json?.error ?? ""))) {
        delete body.generationConfig.thinkingConfig;
        continue;
      }
      const error = geminiError(response.status, json);
      if (error.kind === "unavailable" && attempt < 2) { await new Promise((r) => setTimeout(r, delay)); delay *= 3; continue; }
      if (error.kind === "signed_out") await options.onSignedOut?.();
      throw error;
    }
    const candidate = json?.candidates?.[0];
    const text = (candidate?.content?.parts ?? []).filter((p: any) => typeof p?.text === "string" && !p.thought).map((p: any) => p.text).join("");
    if (!text) {
      const reason = candidate?.finishReason ?? json?.promptFeedback?.blockReason;
      throw new PlanError("other", `The bill couldn't be read${reason ? ` (${reason})` : ""}. Try again.`);
    }
    return text;
  }
}
