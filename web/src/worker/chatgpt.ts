// Requests made with a "Sign in with ChatGPT" token, billed to the user's ChatGPT plan.
// Port of Perfy's ChatGPTClient.swift.
//
// The plan route only accepts the Responses API with `store: false` and `stream: true`, rejects
// `temperature` / `top_p` / `max_output_tokens` and system-role messages (the prompt goes in
// `instructions`), and is only successful once `response.completed` arrives.

import { Endpoint } from "./auth";

export type PlanErrorKind = "usage_limit" | "not_eligible" | "unavailable" | "unsupported" | "signed_out" | "other";

export class PlanError extends Error {
  constructor(public kind: PlanErrorKind, message: string) { super(message); }

  /** Whether "Manage usage" (chatgpt.com/settings/usage) is the helpful next step. */
  get suggestsManageUsage(): boolean { return this.kind === "usage_limit"; }

  static from(code: string | undefined, status: number, message: string | undefined): PlanError {
    switch (code) {
      case "subscription_sharing_usage_limit_exceeded":
        return new PlanError("usage_limit", "You've reached the usage limit you allowed for Ethrayi. You can raise it in your account's usage settings.");
      case "subscription_sharing_user_not_eligible":
        return new PlanError("not_eligible", "This account can't be used with Ethrayi — it needs a ChatGPT Plus or Pro plan.");
      case "subscription_sharing_usage_unavailable":
      case "subscription_sharing_user_unavailable":
        return new PlanError("unavailable", "Reading bills is temporarily unavailable. Try again in a moment.");
      case "subscription_sharing_unsupported_capability":
        return new PlanError("unsupported", `That isn't supported right now (${message ?? code}).`);
      case "insufficient_quota":
        return new PlanError("usage_limit", "This API key has run out of credit. Add credit at platform.openai.com, then try again.");
      case "invalid_api_key":
        return new PlanError("signed_out", "OpenAI no longer accepts this API key. Sign in again with a valid one.");
      case "subscription_sharing_invalid_user":
        return new PlanError("signed_out", "Your session has ended. Please sign in again.");
    }
    if (status === 401) return new PlanError("signed_out", "Your session has ended. Please sign in again.");
    if (status === 503) return new PlanError("unavailable", "Reading bills is temporarily unavailable. Try again in a moment.");
    const detail = [message, code && `code: ${code}`].filter(Boolean).join(" — ");
    return new PlanError("other", detail || `The request failed (HTTP ${status}). Try again.`);
  }
}

export interface ModelOption { id: string; label: string }

/** Models offered for plan usage: entries with `visibility == "list"`, showing `display_name`, sending `slug`. */
export async function listModels(token: string): Promise<ModelOption[]> {
  const response = await fetch(`${Endpoint.api}/models`, { headers: { Authorization: `Bearer ${token}` } });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw errorFromBody(json, response.status);
  const entries = (Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : []) as Record<string, unknown>[];
  return entries.flatMap((entry) => {
    if (typeof entry.visibility === "string" && entry.visibility !== "list") return [];
    const slug = typeof entry.slug === "string" ? entry.slug : typeof entry.id === "string" ? entry.id : null;
    if (!slug) return [];
    return [{ id: slug, label: typeof entry.display_name === "string" ? entry.display_name : slug }];
  });
}

export type InputContent =
  | { type: "input_text"; text: string }
  | { type: "input_image"; image_url: string }
  /** A recording (16 kHz mono WAV, base64). Only for readers that hear audio: Gemini, OpenRouter. */
  | { type: "input_audio"; data: string; format: "wav" };

export interface RespondOptions {
  token: string;
  model: string;
  instructions: string;
  content: InputContent[];
  /** Strict structured output. Dropped automatically if the plan route refuses it. */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  /** Called when the plan route reports the session gone, before the error is rethrown. */
  onSignedOut?: () => Promise<void>;
}

/** One request with bounded retry for "temporarily unavailable", per OpenAI's recovery guidance. */
export async function respond(options: RespondOptions): Promise<string> {
  let schema = options.jsonSchema;
  let delay = 1000;
  for (let attempt = 0; ; attempt++) {
    try {
      return await stream({ ...options, jsonSchema: schema });
    } catch (error) {
      if (!(error instanceof PlanError)) throw error;
      if (error.kind === "unsupported" && schema) { schema = undefined; continue; } // instructions alone carry the format
      if (error.kind === "unavailable" && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay *= 3;
        continue;
      }
      if (error.kind === "signed_out") await options.onSignedOut?.();
      throw error;
    }
  }
}

async function stream(options: RespondOptions): Promise<string> {
  const body: Record<string, unknown> = {
    model: options.model,
    instructions: options.instructions,
    input: [{ type: "message", role: "user", content: options.content }],
    store: false,
    stream: true,
  };
  if (options.jsonSchema) {
    body.text = { format: { type: "json_schema", name: options.jsonSchema.name, strict: true, schema: options.jsonSchema.schema } };
  }

  let response: Response;
  try {
    response = await fetch(`${Endpoint.api}/responses`, {
      method: "POST",
      headers: { Authorization: `Bearer ${options.token}`, "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(75_000),
    });
  } catch (error) {
    throw new PlanError("other", (error as Error)?.name === "TimeoutError"
      ? "Reading the bill took too long. Try again — a closer, flatter photo reads faster."
      : "Couldn't reach OpenAI. Check your connection and try again.");
  }
  if (!response.ok || !response.body) {
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    throw errorFromBody(json, response.status);
  }

  // Server-sent events: one JSON object per `data:` line, typed by its "type" field.
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let output = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += value;
    const lines = buffer.split("\n");
    buffer = done ? "" : (lines.pop() ?? "");
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;
      let event: Record<string, any>;
      try { event = JSON.parse(payload); } catch { continue; }
      switch (event.type) {
        case "response.output_text.delta":
          output += typeof event.delta === "string" ? event.delta : "";
          break;
        case "response.completed":
          if (!output) output = finalText(event.response);
          if (!output) throw new PlanError("other", "The bill couldn't be read. Try again.");
          await reader.cancel().catch(() => {});
          return output;
        case "response.failed":
          throw PlanError.from(event.response?.error?.code, 200, event.response?.error?.message);
        case "response.incomplete": {
          const reason = event.response?.incomplete_details?.reason;
          throw new PlanError("other", `Reading stopped before finishing${reason ? ` (${reason})` : ""}. Try again.`);
        }
        case "error":
          throw PlanError.from(event.code ?? event.error?.code, 200, event.message ?? event.error?.message);
      }
    }
    if (done) break;
  }
  throw new PlanError("other", "The connection closed before the bill was read. Try again.");
}

/** Fallback: pull the text out of the completed response object. */
function finalText(response: any): string {
  const items: any[] = Array.isArray(response?.output) ? response.output : [];
  return items.flatMap((item) => (Array.isArray(item?.content) ? item.content : []))
    .filter((part: any) => part?.type === "output_text" && typeof part.text === "string")
    .map((part: any) => part.text as string)
    .join("");
}

function errorFromBody(json: Record<string, unknown>, status: number): PlanError {
  const error = json.error as { code?: string; message?: string } | undefined;
  return PlanError.from(error?.code, status, error?.message);
}
