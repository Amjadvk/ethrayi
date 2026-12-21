// The AI providers a user can bring their own key for, besides Gemini (gemini.ts) and OpenAI
// (chatgpt.ts): Claude, through Anthropic's official SDK, and OpenRouter (one key, many models).
// Each reads a bill or a list of orders into the same JSON, and maps its errors onto PlanError
// so the app reacts the same way whichever provider is behind it.

import Anthropic from "@anthropic-ai/sdk";
import { PlanError, type InputContent } from "./chatgpt";
import { PROVIDER_TIMEOUT_MS } from "./gemini";

export type KeyKind = "gemini" | "api_key" | "anthropic" | "openrouter";

/** What each provider uses when the user hasn't picked a model. They can change it in Account. */
export const DEFAULT_MODELS: Record<KeyKind, string> = {
  gemini: "gemini-3.5-flash-lite",
  api_key: "", // OpenAI: the first of OPENAI_MODELS the key can use (chatgpt.ts)
  anthropic: "claude-opus-5-5",
  openrouter: "google/gemini-3.5-flash-lite",
};

export const PROVIDER_NAMES: Record<KeyKind, string> = { gemini: "Google Gemini", api_key: "OpenAI", anthropic: "Claude", openrouter: "OpenRouter" };

/** Which provider a key most likely belongs to, by its prefix. Order matters: sk-ant- and sk-or- are also sk-. */
export function guessProvider(key: string): KeyKind[] {
  if (key.startsWith("sk-ant-")) return ["anthropic"];
  if (key.startsWith("sk-or-")) return ["openrouter"];
  if (key.startsWith("sk-")) return ["api_key"];
  if (key.startsWith("AIza")) return ["gemini"];
  return ["gemini", "api_key", "anthropic", "openrouter"];
}

// --- Claude --------------------------------------------------------------------------------------

export async function checkAnthropicKey(key: string): Promise<"ok" | "invalid" | "error"> {
  try {
    await new Anthropic({ apiKey: key, maxRetries: 0, timeout: 15_000 }).models.list({ limit: 1 });
    return "ok";
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return "invalid";
    return "error";
  }
}

// Server-side fallback (when a model's safety check declines) exists on these models only.
const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5)/;
// Effort exists on the current families; reading a bill is transcription, so low effort is enough.
const EFFORT_MODELS = /^claude-(opus-5|opus-4-[5-8]|sonnet-5|haiku-5|fable-5)/;

export async function anthropicGenerate(options: {
  key: string; model: string; instructions: string; content: InputContent[]; schema: Record<string, unknown>; onSignedOut?: () => Promise<void>;
}): Promise<string> {
  const client = new Anthropic({ apiKey: options.key, maxRetries: 2, timeout: PROVIDER_TIMEOUT_MS });
  const content: Anthropic.Beta.BetaContentBlockParam[] = options.content.map((part) => {
    if (part.type === "input_text") return { type: "text", text: part.text };
    if (part.type === "input_audio") throw new PlanError("unsupported", "Claude can't listen to recordings. Use the phone's dictation instead.");
    const match = part.image_url.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,(.*)$/);
    if (!match) throw new PlanError("other", "That photo couldn't be sent. Try again.");
    return { type: "image", source: { type: "base64", media_type: match[1] as "image/jpeg", data: match[2]! } };
  });

  const ask = async (structured: boolean) => {
    const params: Record<string, unknown> = {
      model: options.model,
      max_tokens: 16000,
      system: options.instructions,
      messages: [{ role: "user", content }],
      output_config: {
        ...(structured ? { format: { type: "json_schema", schema: options.schema } } : {}),
        ...(EFFORT_MODELS.test(options.model) ? { effort: "low" } : {}),
      },
    };
    if (FALLBACK_MODELS.test(options.model)) {
      params.betas = ["server-side-fallback-2026-07-01"];
      params.fallbacks = "default";
    }
    return client.beta.messages.create(params as unknown as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming);
  };

  let response: Anthropic.Beta.BetaMessage;
  try {
    try {
      response = await ask(true);
    } catch (error) {
      // A model the user picked that predates structured output: ask again with the format in the prompt only.
      if (error instanceof Anthropic.BadRequestError && /output_config|format|schema/i.test(error.message)) response = await ask(false);
      else throw error;
    }
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      await options.onSignedOut?.();
      throw new PlanError("signed_out", "Anthropic no longer accepts this Claude key. Sign in again with a valid one.");
    }
    if (error instanceof Anthropic.NotFoundError) throw new PlanError("other", `Claude doesn't know the model "${options.model}". Pick another in Account.`);
    if (error instanceof Anthropic.RateLimitError) throw new PlanError("usage_limit", "This Claude key has hit its rate or spending limit. Wait a minute and try again, or raise it in the Claude Console.");
    if (error instanceof Anthropic.InternalServerError || (error instanceof Anthropic.APIError && error.status === 529)) {
      throw new PlanError("unavailable", "Claude is busy right now. Try again in a moment.");
    }
    if (error instanceof Anthropic.APIConnectionTimeoutError) throw new PlanError("other", "Reading the bill took too long. Try again — a closer, flatter photo reads faster.");
    if (error instanceof Anthropic.APIConnectionError) throw new PlanError("unavailable", "Couldn't reach Anthropic. Try again in a moment.");
    if (error instanceof Anthropic.APIError) throw new PlanError("other", `${error.message} (HTTP ${error.status})`);
    throw error;
  }
  if (response.stop_reason === "refusal") throw new PlanError("other", "Claude declined to read this. Try again, or use another model.");
  const text = response.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("");
  if (!text) throw new PlanError("other", "The bill couldn't be read. Try again.");
  return text;
}

// --- OpenRouter (OpenAI-style chat completions, one key for many models) --------------------------

const OPENROUTER = "https://openrouter.ai/api/v1";

export async function checkOpenRouterKey(key: string): Promise<"ok" | "invalid" | "error"> {
  const response = await fetch(`${OPENROUTER}/key`, { headers: { Authorization: `Bearer ${key}` } });
  if (response.ok) return "ok";
  return response.status === 401 || response.status === 403 ? "invalid" : "error";
}

export async function openRouterGenerate(options: {
  key: string; model: string; instructions: string; content: InputContent[]; schema: Record<string, unknown>; name: string; onSignedOut?: () => Promise<void>;
}): Promise<string> {
  const parts = options.content.map((part) => {
    if (part.type === "input_text") return { type: "text", text: part.text };
    if (part.type === "input_audio") return { type: "input_audio", input_audio: { data: part.data, format: part.format } };
    return { type: "image_url", image_url: { url: part.image_url } };
  });
  const body = {
    model: options.model,
    messages: [{ role: "system", content: options.instructions }, { role: "user", content: parts }],
    response_format: { type: "json_schema", json_schema: { name: options.name, strict: true, schema: options.schema } },
  };
  let delay = 1000;
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(`${OPENROUTER}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${options.key}`, "Content-Type": "application/json", "HTTP-Referer": "https://ethrayi.amjadk.workers.dev", "X-Title": "Ethrayi" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
    } catch (error) {
      throw new PlanError("other", (error as Error)?.name === "TimeoutError"
        ? "Reading the bill took too long. Try again — a closer, flatter photo reads faster."
        : "Couldn't reach OpenRouter. Check your connection and try again.");
    }
    const json = (await response.json().catch(() => ({}))) as any;
    if (!response.ok) {
      const message: string | undefined = json?.error?.message;
      if ((response.status === 502 || response.status === 503) && attempt < 2) { await new Promise((r) => setTimeout(r, delay)); delay *= 3; continue; }
      if (response.status === 401 || response.status === 403) { await options.onSignedOut?.(); throw new PlanError("signed_out", "OpenRouter no longer accepts this key. Sign in again with a valid one."); }
      if (response.status === 402) throw new PlanError("usage_limit", "This OpenRouter key is out of credits. Top it up on openrouter.ai.");
      if (response.status === 429) throw new PlanError("usage_limit", "This OpenRouter key has hit its rate limit. Wait a minute and try again.");
      if (response.status >= 500) throw new PlanError("unavailable", "OpenRouter is busy right now. Try again in a moment.");
      throw new PlanError("other", message ? `${message} (HTTP ${response.status})` : `The request failed (HTTP ${response.status}). Try again.`);
    }
    const text: string = json?.choices?.[0]?.message?.content ?? "";
    if (!text) throw new PlanError("other", "The bill couldn't be read. Try again, or pick another model in Account.");
    return text;
  }
}

// --- OpenAI speech to text (voice orders on an OpenAI key) ----------------------------------------

export async function openAITranscribe(key: string, wavBase64: string, prompt: string): Promise<string> {
  const bytes = Uint8Array.from(atob(wavBase64), (c) => c.charCodeAt(0));
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "audio/wav" }), "orders.wav");
  form.append("model", "gpt-4o-mini-transcribe");
  form.append("prompt", prompt.slice(0, 800));
  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
  const json = (await response.json().catch(() => ({}))) as { text?: string; error?: { message?: string } };
  if (!response.ok) {
    if (response.status === 401) throw new PlanError("signed_out", "OpenAI no longer accepts this key. Sign in again with a valid one.");
    if (response.status === 429) throw new PlanError("usage_limit", "This OpenAI key has hit its rate or quota limit. Wait a minute and try again.");
    throw new PlanError("other", json.error?.message ?? `Couldn't listen to that recording (HTTP ${response.status}).`);
  }
  return (json.text ?? "").trim();
}
