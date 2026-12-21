import { Hono, type Context } from "hono";
import type { BillSession } from "../shared/model";
import { parseMatches, parseScanReply, ScanParseError, type ScanReply } from "../shared/scan";
import type { Group, MatchRequestBody, Person, SavedSplit, ScanRequestBody } from "../shared/types";
import { AuthError, canUsePlan, currentUser, hasSession, invalidateSession, isApiKey, validAccessToken } from "./auth";
import { listModels, PlanError, respond, type InputContent } from "./chatgpt";
import type { AppEnv, UserRow } from "./env";
import { backupGenerate } from "./backup";
import { geminiGenerate } from "./gemini";
import { MAX_AUDIO_CHARS, transcribe, VOICE_AUDIO_SCHEMA, VOICE_SCHEMA, voiceInstructions, whisperPrompt } from "./voice";
import { anthropicGenerate, DEFAULT_MODELS, openAITranscribe, openRouterGenerate, type KeyKind } from "./providers";
import { parseVoiceOrders, type VoiceReply } from "../shared/voice";
import { MATCH_INSTRUCTIONS, MATCH_SCHEMA, matchRequestText, SCAN_INSTRUCTIONS, SCAN_SCHEMA, scanRequestText } from "./scanPrompt";

export const api = new Hono<AppEnv>();

const MAX_IMAGE_CHARS = 8_000_000; // ~6 MB of JPEG; the browser sends ~300 KB after downscaling

api.use("*", async (c, next) => {
  const user = await currentUser(c);
  if (!user || !hasSession(user)) return c.json({ error: "You're not signed in.", code: "not_signed_in" }, 401);
  c.set("user", user);
  await next();
});

class BadRequest extends Error {}

/** The owner's data lives in this D1; everyone else's stays on their own phone (see env.ts). */
export const isOwner = (env: AppEnv["Bindings"], user: UserRow) =>
  (env.OWNER_ACCOUNTS ?? "").split(",").map((id) => id.trim()).filter(Boolean).includes(user.id);

// People, groups and history are only ever stored here for the owner.
api.use("*", async (c, next) => {
  if (/^\/api\/(people|groups|splits)(\/|$)/.test(c.req.path) && !isOwner(c.env, c.get("user"))) {
    return c.json({ error: "Your people and history are kept on your phone, not on this server.", code: "device_storage" }, 403);
  }
  await next();
});

/** How voice orders reach a reader: the recording itself, or text from the phone's own dictation. */
function voiceMode(env: AppEnv["Bindings"], user: UserRow): "audio" | "dictation" {
  if (isOwner(env, user)) return "audio"; // Whisper on the owner's Cloudflare
  return user.kind === "gemini" || user.kind === "openrouter" || user.kind === "api_key" ? "audio" : "dictation";
}

// --- Account -------------------------------------------------------------------------------

api.get("/me", async (c) => {
  const user = c.get("user");
  const owner = isOwner(c.env, user);
  const passkeys = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?").bind(user.id).first<number>("n").catch(() => 0);
  return c.json({ passkeys: passkeys ?? 0,
    email: user.email, model: user.model, canUsePlan: canUsePlan(user), kind: user.kind, mePersonId: user.me_person_id ?? null,
    account: user.id, storage: owner ? "cloud" : "device", voice: voiceMode(c.env, user),
    defaultModel: user.kind === "gemini" ? c.env.GEMINI_MODEL || DEFAULT_MODELS.gemini : user.kind === "chatgpt" ? "" : DEFAULT_MODELS[user.kind as KeyKind],
  });
});

api.get("/models", async (c) => {
  const user = c.get("user");
  return c.json(await listModels(await validAccessToken(c.env, user)));
});

api.put("/settings", async (c) => {
  const body = await c.req.json<{ model?: string | null; mePersonId?: string | null }>();
  const user = c.get("user");
  if ("model" in body) {
    await c.env.DB.prepare("UPDATE users SET model = ?, updated_at = ? WHERE id = ?").bind(body.model?.trim() || null, Date.now(), user.id).run();
  }
  if ("mePersonId" in body) {
    await c.env.DB.prepare("UPDATE users SET me_person_id = ?, updated_at = ? WHERE id = ?").bind(body.mePersonId || null, Date.now(), user.id).run();
  }
  return c.json({ ok: true });
});

// --- People and groups ---------------------------------------------------------------------

api.get("/people", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, name, color_index FROM people WHERE user_id = ? ORDER BY created_at")
    .bind(c.get("user").id).all<{ id: string; name: string; color_index: number }>();
  return c.json(results.map((r): Person => ({ id: r.id, name: r.name, colorIndex: r.color_index })));
});

api.post("/people", async (c) => {
  const body = await c.req.json<{ name?: string; colorIndex?: number }>();
  const name = cleanName(body.name);
  const person: Person = { id: crypto.randomUUID(), name, colorIndex: body.colorIndex ?? 0 };
  await c.env.DB.prepare("INSERT INTO people (id, user_id, name, color_index, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(person.id, c.get("user").id, person.name, person.colorIndex, Date.now()).run();
  return c.json(person);
});

api.put("/people/:id", async (c) => {
  const name = cleanName((await c.req.json<{ name?: string }>()).name);
  await c.env.DB.prepare("UPDATE people SET name = ? WHERE id = ? AND user_id = ?").bind(name, c.req.param("id"), c.get("user").id).run();
  return c.json({ ok: true });
});

api.delete("/people/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM people WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  return c.json({ ok: true });
});

api.get("/groups", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, name, member_ids, color_index FROM groups WHERE user_id = ? ORDER BY created_at")
    .bind(c.get("user").id).all<{ id: string; name: string; member_ids: string; color_index: number }>();
  return c.json(results.map((r): Group => ({ id: r.id, name: r.name, memberIds: JSON.parse(r.member_ids), colorIndex: r.color_index })));
});

api.post("/groups", async (c) => {
  const body = await c.req.json<{ name?: string; memberIds?: string[]; colorIndex?: number }>();
  const group: Group = { id: crypto.randomUUID(), name: cleanName(body.name), memberIds: body.memberIds ?? [], colorIndex: body.colorIndex ?? 0 };
  await c.env.DB.prepare("INSERT INTO groups (id, user_id, name, member_ids, color_index, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(group.id, c.get("user").id, group.name, JSON.stringify(group.memberIds), group.colorIndex, Date.now()).run();
  return c.json(group);
});

api.put("/groups/:id", async (c) => {
  const body = await c.req.json<{ name?: string; memberIds?: string[] }>();
  await c.env.DB.prepare("UPDATE groups SET name = ?, member_ids = ? WHERE id = ? AND user_id = ?")
    .bind(cleanName(body.name), JSON.stringify(body.memberIds ?? []), c.req.param("id"), c.get("user").id).run();
  return c.json({ ok: true });
});

api.delete("/groups/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM groups WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  return c.json({ ok: true });
});

// --- Reading bills -------------------------------------------------------------------------

async function modelFor(c: Context<AppEnv>, token: string): Promise<string> {
  const user = c.get("user");
  if (user.model) return user.model;
  // Nothing picked yet. Plan usage: the first model offered. API key: the first preferred model
  // the key can use (the key's list also holds embeddings, audio and the like). Remember it.
  const models = await listModels(token);
  const preferred = (c.env.OPENAI_MODELS || "gpt-5.1,gpt-5,gpt-5-mini,gpt-4.1,gpt-4o").split(",").map((m) => m.trim()).filter(Boolean);
  const chosen = isApiKey(user) ? preferred.find((id) => models.some((m) => m.id === id)) : models[0]?.id;
  if (!chosen) throw new PlanError("other", "Reading bills isn't available on this account.");
  await c.env.DB.prepare("UPDATE users SET model = ? WHERE id = ?").bind(chosen, user.id).run();
  return chosen;
}

/** One model call on whatever the user signed in with: ChatGPT plan, or their own Gemini, OpenAI,
 *  Claude or OpenRouter key. */
async function generate(c: Context<AppEnv>, user: UserRow, instructions: string, content: InputContent[], jsonSchema: { name: string; schema: Record<string, unknown> }): Promise<string> {
  const token = await validAccessToken(c.env, user);
  // A provider refusing an API key shows its error but doesn't sign anyone out: one odd 401/403
  // used to wipe the stored key and every session, which logged Amjad out of his phone.
  const onSignedOut = isApiKey(user) ? undefined : () => invalidateSession(c.env, user.id);
  if (user.kind === "gemini") {
    return geminiGenerate({ key: token, model: user.model || c.env.GEMINI_MODEL || DEFAULT_MODELS.gemini, instructions, content, onSignedOut });
  }
  if (user.kind === "anthropic") {
    return anthropicGenerate({ key: token, model: user.model || DEFAULT_MODELS.anthropic, instructions, content, schema: jsonSchema.schema, onSignedOut });
  }
  if (user.kind === "openrouter") {
    return openRouterGenerate({ key: token, model: user.model || DEFAULT_MODELS.openrouter, instructions, content, schema: jsonSchema.schema, name: jsonSchema.name, onSignedOut });
  }
  return respond({ token, model: await modelFor(c, token), instructions, content, jsonSchema, onSignedOut });
}

/** Reads a bill (photo or text) and maps the orders onto its lines. No splitting happens here. */
api.post("/scan", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<ScanRequestBody>();
  const hasImage = typeof body.imageDataUrl === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(body.imageDataUrl);
  const hasText = typeof body.text === "string" && body.text.trim().length > 0;
  if (!hasImage && !hasText) throw new BadRequest("Add a photo of the bill, or type it in.");
  if (hasImage && body.imageDataUrl!.length > MAX_IMAGE_CHARS) throw new BadRequest("That photo is too large. Try again with a smaller one.");
  const request: ScanRequestBody = {
    imageDataUrl: hasImage ? body.imageDataUrl : undefined,
    text: hasText ? String(body.text).slice(0, 20_000) : undefined,
    orders: cleanOrders(body.orders),
  };

  const content: InputContent[] = [{ type: "input_text", text: scanRequestText(request) }];
  if (request.imageDataUrl) content.push({ type: "input_image", image_url: request.imageDataUrl });
  const ask = (extra?: string) => generate(c, user, SCAN_INSTRUCTIONS + (extra ? `\n\n${extra}` : ""), content, { name: "ethrayi_bill", schema: SCAN_SCHEMA });

  const readWithKey = async (): Promise<ScanReply> => {
    try {
      return parseScanReply(await ask());
    } catch (error) {
      if (!(error instanceof ScanParseError)) throw error;
      // One automatic retry when the reply isn't in the format at all.
      return parseScanReply(await ask("Your previous reply was not valid. Reply with only the JSON object."));
    }
  };

  let reply: ScanReply;
  let reader: "primary" | "backup" = "primary";
  try {
    reply = await readWithKey();
  } catch (error) {
    if (!shouldUseBackup(error) || !isOwner(c.env, user)) throw error;
    // The user's reader failed (outage, quota, timeout, garbled reply): read it with the backup.
    console.log(JSON.stringify({ reader: user.kind, failed: (error as Error)?.message?.slice(0, 160), fallingBackTo: "workers-ai" }));
    reply = parseScanReply(await backupGenerate(c.env, SCAN_INSTRUCTIONS, content, SCAN_SCHEMA));
    reader = "backup";
  }
  if (reply.items.length === 0) throw new BadRequest("No dishes could be read from this bill. Try a clearer, flatter photo, or type it in.");
  return c.json({ ...reply, reader });
});

/** Re-runs matching against a bill that has already been read. */
api.post("/match", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<MatchRequestBody>();
  const request: MatchRequestBody = {
    items: (Array.isArray(body.items) ? body.items : []).slice(0, 300).map((i, index) => ({ index: Number.isInteger(i.index) ? i.index : index, name: String(i.name ?? "").slice(0, 120), quantity: Math.max(1, Math.trunc(Number(i.quantity) || 1)) })),
    orders: cleanOrders(body.orders),
  };
  if (request.items.length === 0 || request.orders.length === 0) return c.json({ matches: [] });
  const content: InputContent[] = [{ type: "input_text", text: matchRequestText(request) }];
  let reply: string;
  try {
    reply = await generate(c, user, MATCH_INSTRUCTIONS, content, { name: "ethrayi_matches", schema: MATCH_SCHEMA });
  } catch (error) {
    if (!shouldUseBackup(error) || !isOwner(c.env, user)) throw error;
    reply = await backupGenerate(c.env, MATCH_INSTRUCTIONS, content, MATCH_SCHEMA);
  }
  return c.json({ matches: parseMatches(reply) });
});

/** Orders said out loud → who had what. The owner's recordings go to Whisper on this Cloudflare;
 *  everyone else's go to their own key: Gemini and OpenRouter hear the audio directly, an OpenAI key
 *  transcribes it first, and Claude gets the text from the phone's own dictation. Names come back as
 *  heard (or as the known person they plainly are); the app matches them and shows a preview. */
api.post("/voice", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ audio?: string; text?: string; people?: unknown; dishes?: unknown; me?: unknown }>();
  const list = (value: unknown, max: number) => (Array.isArray(value) ? value : [])
    .map((v) => (typeof v === "string" ? v.trim().slice(0, 60) : "")).filter(Boolean).slice(0, max);
  const people = list(body.people, 80);
  const dishes = list(body.dishes, 40);
  const me = typeof body.me === "string" && body.me.trim() ? body.me.trim().slice(0, 60) : null;
  const instructions = voiceInstructions(me, people);
  const ask = (content: InputContent[], schema: Record<string, unknown>) =>
    generate(c, user, instructions, content, { name: "ethrayi_voice_orders", schema });

  let transcript = typeof body.text === "string" ? body.text.trim().slice(0, 8000) : "";
  if (!transcript) {
    if (typeof body.audio !== "string" || !/^data:[^,]{0,160};base64,/.test(body.audio) || body.audio.length < 2000) {
      throw new BadRequest("Nothing was recorded. Try again, a little closer to the phone.");
    }
    if (body.audio.length > MAX_AUDIO_CHARS) throw new BadRequest("That recording is too long. Keep it under a few minutes.");
    const isWav = /^data:audio\/(wav|x-wav|wave)[;,]/.test(body.audio);
    const audio = body.audio.replace(/^data:[^,]+,/, "");

    if (isOwner(c.env, user)) {
      transcript = await transcribe(c.env, body.audio, people, dishes);
    } else if ((user.kind === "gemini" || user.kind === "openrouter") && isWav) {
      // One call: the reader listens and returns the transcript with the orders.
      const reply = await ask([
        { type: "input_audio", data: audio, format: "wav" },
        { type: "input_text", text: "The recording above is someone at the table saying who had what. Also return what was said, word for word, as \"transcript\"." },
      ], VOICE_AUDIO_SCHEMA);
      const heard = (() => { try { return String(JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1)).transcript ?? ""); } catch { return ""; } })();
      const orders = parseVoiceOrders(reply);
      if (!orders.length && !heard) throw new BadRequest("Didn't catch anything. Try again, a little closer to the phone.");
      const result: VoiceReply = { transcript: heard, orders };
      return c.json(result);
    } else if (user.kind === "api_key" && isWav) {
      transcript = await openAITranscribe(await validAccessToken(c.env, user), audio, whisperPrompt(people, dishes));
    } else {
      throw new BadRequest("Voice orders with this key use the phone's dictation. Tap the mic again and speak.");
    }
  }
  if (!transcript) throw new BadRequest("Didn't catch anything. Try again, a little closer to the phone.");

  const content: InputContent[] = [{ type: "input_text", text: `What was said:\n${transcript}` }];
  let reply: string;
  try {
    reply = await ask(content, VOICE_SCHEMA);
  } catch (error) {
    if (!shouldUseBackup(error) || !isOwner(c.env, user)) throw error;
    reply = await backupGenerate(c.env, instructions, content, VOICE_SCHEMA);
  }
  const result: VoiceReply = { transcript, orders: parseVoiceOrders(reply) };
  return c.json(result);
});

// --- History -------------------------------------------------------------------------------

/** Every finished split, newest first. Sessions are small, so History gets them whole: it needs
 *  venues, people and totals for its cards and search, and Home ranks groups by last use. */
api.get("/splits", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT data FROM splits WHERE user_id = ? ORDER BY created_at DESC LIMIT 500")
    .bind(c.get("user").id).all<{ data: string }>();
  return c.json(results.flatMap((r) => {
    const data = JSON.parse(r.data) as Partial<SavedSplit>;
    return data.session ? [data.session] : []; // rows from the first web version have no session
  }));
});

/** Seals a finished split. From here on it's a read-only record. */
api.post("/splits", async (c) => {
  const { session } = await c.req.json<SavedSplit>();
  if (!session || typeof session.id !== "string" || !session.receipt || !Array.isArray(session.participants)) {
    throw new BadRequest("That split is incomplete.");
  }
  const sealed: BillSession = { ...session, isSettled: true, updatedAt: Date.now() };
  const title = (sealed.receipt?.restaurantName ?? sealed.title ?? "Split").slice(0, 120);
  const userId = c.get("user").id;
  // Insert once; a split that's already sealed is never overwritten.
  await c.env.DB.prepare("INSERT OR IGNORE INTO splits (id, user_id, title, data, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(sealed.id, userId, title, JSON.stringify({ session: sealed }), sealed.createdAt || Date.now()).run();
  return c.json({ id: sealed.id });
});

api.get("/splits/:id", async (c) => {
  const row = await c.env.DB.prepare("SELECT data FROM splits WHERE id = ? AND user_id = ?")
    .bind(c.req.param("id"), c.get("user").id).first<{ data: string }>();
  const session = row ? (JSON.parse(row.data) as Partial<SavedSplit>).session : undefined;
  if (!session) return c.json({ error: "This split is no longer in your history." }, 404);
  return c.json(session);
});

api.delete("/splits/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM splits WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  return c.json({ ok: true });
});

// --- Errors --------------------------------------------------------------------------------

api.onError((error, c) => {
  if (error instanceof BadRequest) return c.json({ error: error.message, code: "bad_request" }, 400);
  if (error instanceof AuthError) {
    const status = error.code === "not_signed_in" || error.code === "session_expired" ? 401 : 400;
    return c.json({ error: error.message, code: error.code }, status);
  }
  if (error instanceof PlanError) {
    const status = error.kind === "signed_out" ? 401 : error.kind === "usage_limit" ? 429 : 502;
    return c.json({ error: error.message, code: error.kind, manageUsage: error.suggestsManageUsage }, status);
  }
  if (error instanceof ScanParseError) return c.json({ error: error.message, code: "bad_reply" }, 502);
  console.error(error);
  return c.json({ error: "Something went wrong. Please try again.", code: "server" }, 500);
});

function cleanName(name: unknown): string {
  const clean = typeof name === "string" ? name.trim().replace(/\s+/g, " ").slice(0, 60) : "";
  if (!clean) throw new BadRequest("Give it a name.");
  return clean;
}

/** Anything that isn't the user's own mistake (a bad photo or request) gets a second chance with the
 *  backup reader: an outage, a quota or rate limit, a timeout, an expired key, a garbled reply. */
function shouldUseBackup(error: unknown): boolean {
  return !(error instanceof BadRequest);
}

function cleanOrders(orders: unknown): ScanRequestBody["orders"] {
  return (Array.isArray(orders) ? orders : []).slice(0, 200).flatMap((o: any) => {
    const dish = String(o?.dish ?? "").trim().slice(0, 120);
    if (!dish) return [];
    return [{ id: String(o.id), person: String(o.person ?? "").slice(0, 60), dish, quantity: Math.max(1, Math.min(99, Math.trunc(Number(o.quantity) || 1))) }];
  });
}
