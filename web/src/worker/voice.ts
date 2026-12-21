// Taking orders by voice: the recording → text (Workers AI Whisper, the same model Amjad's Oyal app
// uses) → who had what (the user's own reader, with the backup reader behind it). Matching spoken
// names to people happens in the app (shared/voice.ts), so it can be checked and corrected.

import { PlanError } from "./chatgpt";
import type { Env } from "./env";

export const WHISPER_MODEL = "@cf/openai/whisper-large-v3-turbo";
export const MAX_AUDIO_CHARS = 12_000_000; // ~9 MB of audio, far more than a few minutes of speech

// Bias recognition towards what's said at an Indian (often Kerala) table.
const DISH_VOCAB = "Parotta, porotta, chapati, appam, puttu, idiyappam, idli, dosa, masala dosa, ghee roast, uthappam, vada, sambar, " +
  "biryani, chicken biryani, mandi, al faham, shawarma, kuzhimandi, fried rice, noodles, meals, kappa, beef fry, beef roast, chicken curry, " +
  "chilli chicken, chicken 65, fish curry, fish fry, egg roast, paneer, butter chicken, naan, kulcha, tea, chai, coffee, lime juice, " +
  "fresh lime soda, mojito, milkshake, falooda, ice cream, water bottle.";

/** Words to listen for: the user's people and dishes, and what's usually ordered. */
export function whisperPrompt(names: string[], dishes: string[]): string {
  return [
    "Restaurant order: who had what.",
    names.length ? `Names: ${names.slice(0, 60).join(", ")}.` : "",
    `Dishes: ${DISH_VOCAB}`,
    dishes.length ? `Also: ${dishes.slice(0, 40).join(", ")}.` : "",
  ].filter(Boolean).join(" ");
}

export async function transcribe(env: Env, audioDataUrl: string, names: string[], dishes: string[]): Promise<string> {
  if (!env.AI) throw new PlanError("unavailable", "Voice orders are unavailable right now. Type them instead.");
  const audio = audioDataUrl.replace(/^data:[^,]+,/, "");
  const prompt = whisperPrompt(names, dishes);
  try {
    const out = await env.AI.run(WHISPER_MODEL as Parameters<Ai["run"]>[0], {
      audio, task: "transcribe", vad_filter: true, initial_prompt: prompt,
    } as never) as { text?: string };
    return (out?.text ?? "").trim();
  } catch (error) {
    console.log(JSON.stringify({ voice: "whisper", ok: false, error: (error as Error)?.message?.slice(0, 200) }));
    throw new PlanError("unavailable", "Couldn't listen to that recording. Try again, or type the orders.");
  }
}

export function voiceInstructions(me: string | null, known: string[]): string {
  return `You turn a spoken restaurant order into who had what, for Ethrayi, a bill-splitting app. The text is speech-to-text from someone at a table in India (often Kerala), so names and dishes may be mis-heard or oddly spelled. Reply with ONE JSON object and nothing else: {"orders":[{"people":[string],"dish":string,"quantity":integer}]}.

Rules:
- One entry per dish per person: "Sanu had a tea and two masala dosas" is two entries.
- A dish people share is ONE entry listing everyone sharing it ("Najim and Divin shared a biryani"). A dish that several people each had separately ("we all had a tea") is one entry per person.
- People: when a name sounds like one of the known people, write it exactly as listed (heard "Najeem", known "Najim" → "Najim"). Otherwise write the name as heard, in Title Case. Never invent people or merge two different names.
${me ? `- The speaker is ${me}: "I", "me", "my", "mine" mean "${me}".` : `- "I", "me", "my" mean the speaker: write "You".`}
- Dishes: write the usual menu name in Title Case, fixing obvious mis-hearings ("masala dosha" → "Masala Dosa", "porotta" → "Parotta"). Keep only dishes that were said.
- quantity: a whole number, at least 1. "a", "an", "one" mean 1. If a count came out as a decimal, use the nearest whole number. Listen for corrections ("no, make that three") and keep the final value.
- Ignore filler, the restaurant, prices and anything that isn't who had what.

Known people: ${known.length ? known.slice(0, 80).join(", ") : "none yet"}.`;
}

/** For readers that listen to the recording themselves: the orders plus what was said. */
export const VOICE_AUDIO_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    transcript: { type: "string" },
    orders: {
      type: "array",
      items: {
        type: "object",
        properties: { people: { type: "array", items: { type: "string" } }, dish: { type: "string" }, quantity: { type: "integer" } },
        required: ["people", "dish", "quantity"], additionalProperties: false,
      },
    },
  },
  required: ["transcript", "orders"], additionalProperties: false,
};

export const VOICE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    orders: {
      type: "array",
      items: {
        type: "object",
        properties: { people: { type: "array", items: { type: "string" } }, dish: { type: "string" }, quantity: { type: "integer" } },
        required: ["people", "dish", "quantity"], additionalProperties: false,
      },
    },
  },
  required: ["orders"], additionalProperties: false,
};
