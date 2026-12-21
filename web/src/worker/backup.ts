// The backup bill reader: Cloudflare Workers AI, on Ethrayi's own Cloudflare account. It runs only
// when the reader the user connected (Gemini, OpenAI or ChatGPT) fails, so a scan still gets read.
//
// Llama 4 Scout reads images and follows a JSON schema. It slips decimals more often than Gemini,
// which is fine: every reading goes through shared/repair.ts, which proves it with arithmetic.
// Cost: about 70 neurons per bill (measured 2026-10-14); the free allowance is 10,000 a day.

import { PlanError, type InputContent } from "./chatgpt";
import type { Env } from "./env";

export const BACKUP_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";

export async function backupGenerate(env: Env, instructions: string, content: InputContent[], schema: Record<string, unknown>): Promise<string> {
  if (!env.AI) throw new PlanError("unavailable", "Reading bills is temporarily unavailable. Try again in a moment.");
  const parts = content.flatMap((part): Record<string, unknown>[] => (part.type === "input_text" ? [{ type: "text", text: part.text }]
    : part.type === "input_image" ? [{ type: "image_url", image_url: { url: part.image_url } }] : []));
  const started = Date.now();
  try {
    const result = await env.AI.run(BACKUP_MODEL as Parameters<Ai["run"]>[0], {
      messages: [{ role: "system", content: instructions }, { role: "user", content: parts }],
      response_format: { type: "json_schema", json_schema: schema },
      max_tokens: 2048,
    } as never) as { response?: unknown };
    console.log(JSON.stringify({ reader: "backup", model: BACKUP_MODEL, ok: true, ms: Date.now() - started }));
    const response = result?.response;
    if (response && typeof response === "object") return JSON.stringify(response);
    if (typeof response === "string" && response.trim()) return response;
    throw new PlanError("other", "The bill couldn't be read. Try again.");
  } catch (error) {
    if (error instanceof PlanError) throw error;
    console.log(JSON.stringify({ reader: "backup", model: BACKUP_MODEL, ok: false, ms: Date.now() - started, error: (error as Error)?.message?.slice(0, 200) }));
    // Over the daily free allowance, or Workers AI itself is down.
    throw new PlanError("unavailable", "Reading bills is temporarily unavailable. Try again in a moment.");
  }
}
