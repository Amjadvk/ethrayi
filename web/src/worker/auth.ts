// "Sign in with ChatGPT" — port of Perfy's ChatGPTAuth.swift + IDToken.swift to a Worker.
//
// Browser authorization with PKCE, state and nonce; dynamic registration (the first sign-in uses
// `dynamic_agent_client` and OpenAI issues this user an `oaiapp_…` client ID that later sign-ins
// reuse); a stable per-browser `ext_agent_host_id`; ID-token verification against OpenAI's JWKS;
// refresh-token rotation; revocation on sign-out. Tokens live in D1, encrypted, never in the browser.

import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { formEncode, open, pkceChallenge, randomUrlSafe, seal } from "./crypto";
import type { AppEnv, Env, UserRow } from "./env";
import { checkAnthropicKey, checkOpenRouterKey, guessProvider, PROVIDER_NAMES, type KeyKind } from "./providers";
import { checkGeminiKey } from "./gemini";

export const Endpoint = {
  issuer: "https://auth.openai.com",
  authorize: "https://auth.openai.com/api/accounts/authorize",
  token: "https://auth.openai.com/api/accounts/oauth/token",
  revoke: "https://auth.openai.com/api/accounts/oauth/revoke",
  jwks: "https://auth.openai.com/.well-known/jwks.json",
  api: "https://api.openai.com/v1",
} as const;

const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const DYNAMIC_CLIENT_ID = "dynamic_agent_client";
const CALLBACK_PATH = "/auth/callback";
const SESSION_COOKIE = "ethrayi_session";
const DEVICE_COOKIE = "ethrayi_device";
/** Sessions slide: every use pushes the end out again, so a phone in regular use stays signed in. */
const SESSION_DAYS = 180;
const AUTH_REQUEST_TTL_MS = 10 * 60 * 1000;

const jwks = createRemoteJWKSet(new URL(Endpoint.jwks));

export type AuthErrorCode =
  | "denied" | "state_mismatch" | "missing_code" | "no_client_id" | "account_mismatch"
  | "plan_not_authorized" | "not_signed_in" | "session_expired" | "server" | "hosted_not_approved";

export class AuthError extends Error {
  constructor(public code: AuthErrorCode, message: string) { super(message); }
}

const MESSAGES: Record<AuthErrorCode, string> = {
  denied: "Sign-in was cancelled or denied.",
  state_mismatch: "The sign-in response didn't match this request, so Ethrayi ignored it. Please try again.",
  missing_code: "OpenAI didn't return an authorization code. Please try again.",
  no_client_id: "OpenAI didn't issue a client ID for Ethrayi. Please try again.",
  account_mismatch: "You signed in with a different ChatGPT account than this browser was connected to. Use \"Use a different account\" to switch.",
  plan_not_authorized: "You signed in, but didn't allow Ethrayi to use your ChatGPT plan. Sign in again and approve plan usage.",
  not_signed_in: "You're not signed in.",
  session_expired: "Your session has ended. Please sign in again.",
  server: "Something went wrong talking to OpenAI.",
  hosted_not_approved: "Sign in with ChatGPT isn't switched on for this site yet — OpenAI has to approve it first. Use an API key below for now.",
};

const fail = (code: AuthErrorCode, detail?: string) => new AuthError(code, detail ?? MESSAGES[code]);

// --- Token endpoint ------------------------------------------------------------------------

class TokenError extends Error {
  constructor(public code: string, message?: string) { super(message ?? `OpenAI sign-in error: ${code}`); }
  get isFatalForSession(): boolean {
    return ["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired",
      "refresh_token_invalidated", "refresh_token_reused", "invalid_client"].includes(this.code);
  }
}

async function postForm(url: string, fields: Record<string, string>): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: Object.entries(fields).map(([k, v]) => `${k}=${formEncode(v)}`).join("&"),
  });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const error = json.error;
    const code = typeof error === "string" ? error
      : (error as { code?: string } | undefined)?.code ?? `http_${response.status}`;
    const message = typeof json.error_description === "string" ? json.error_description
      : (error as { message?: string } | undefined)?.message;
    throw new TokenError(code, message);
  }
  return json;
}

const asString = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);
const scopesOf = (v: unknown) => (typeof v === "string" ? v.split(" ").filter(Boolean).sort() : []);

// --- Devices and sessions ------------------------------------------------------------------

interface DeviceRow { id: string; host_id: string; client_id: string | null; email: string | null; id_token_hint: string | null }

function cookieOptions(c: Context<AppEnv>, days: number) {
  const secure = new URL(c.req.url).protocol === "https:";
  return { httpOnly: true, secure, sameSite: "Lax" as const, path: "/", maxAge: days * 86400 };
}

/** The browser's registration record, created on first use with a stable, opaque host ID. */
async function device(c: Context<AppEnv>): Promise<DeviceRow> {
  const id = getCookie(c, DEVICE_COOKIE);
  if (id) {
    const row = await c.env.DB.prepare("SELECT * FROM devices WHERE id = ?").bind(id).first<DeviceRow>();
    if (row) return row;
  }
  const row: DeviceRow = { id: randomUrlSafe(24), host_id: `urn:uuid:${crypto.randomUUID()}`, client_id: null, email: null, id_token_hint: null };
  await c.env.DB.prepare("INSERT INTO devices (id, host_id, created_at) VALUES (?, ?, ?)").bind(row.id, row.host_id, Date.now()).run();
  setCookie(c, DEVICE_COOKIE, row.id, cookieOptions(c, 400));
  return row;
}

export async function currentUser(c: Context<AppEnv>): Promise<UserRow | null> {
  const sid = getCookie(c, SESSION_COOKIE);
  if (!sid) return null;
  const now = Date.now();
  const row = await c.env.DB.prepare(
    "SELECT u.*, s.expires_at AS session_ends FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?",
  ).bind(sid, now).first<UserRow & { session_ends: number }>();
  if (!row) return null;
  const { session_ends, ...user } = row;
  // Renewed at most once a day, so it costs one write a day, not one per request.
  if (session_ends - now < (SESSION_DAYS - 1) * 86400_000) {
    await c.env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE id = ?").bind(now + SESSION_DAYS * 86400_000, sid).run();
    setCookie(c, SESSION_COOKIE, sid, cookieOptions(c, SESSION_DAYS));
  }
  return user;
}

/** A new signed-in session on this browser. */
export async function startSession(c: Context<AppEnv>, userId: string): Promise<void> {
  const sid = randomUrlSafe(32);
  const now = Date.now();
  await c.env.DB.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(sid, userId, now, now + SESSION_DAYS * 86400_000).run();
  setCookie(c, SESSION_COOKIE, sid, cookieOptions(c, SESSION_DAYS));
}

export const isApiKey = (user: UserRow) => user.kind !== "chatgpt";
export const canUsePlan = (user: UserRow) => isApiKey(user) || user.scopes.split(" ").includes(PLAN_SCOPE);
export const hasSession = (user: UserRow) => user.access_token != null && (isApiKey(user) || user.refresh_token != null);

// --- Routes --------------------------------------------------------------------------------

export const auth = new Hono<AppEnv>();

/** What the sign-in screen can offer here. ChatGPT sign-in only works on 127.0.0.1 until OpenAI
 *  issues a client ID for the hosted domain, so the button is hidden where it would only fail. */
auth.get("/config", (c) => {
  const host = new URL(c.req.url).hostname;
  const chatgpt = !!c.env.CHATGPT_CLIENT_ID?.trim() || ["127.0.0.1", "localhost", "[::1]"].includes(host);
  return c.json({ chatgpt });
});

/** Starts sign-in: redirects the browser to OpenAI. */
auth.get("/start", async (c) => {
  const configured = c.env.CHATGPT_CLIENT_ID?.trim();
  // Dynamic registration only accepts a 127.0.0.1 loopback redirect. On a hosted domain, OpenAI
  // rejects the request with a bare JSON error page, so explain it here instead of sending people there.
  const host = new URL(c.req.url).hostname;
  if (!configured && !["127.0.0.1", "localhost", "[::1]"].includes(host)) {
    return c.redirect(`/?auth_error=${encodeURIComponent(MESSAGES.hosted_not_approved)}`);
  }
  const dev = await device(c);
  const clientId = configured || dev.client_id || DYNAMIC_CLIENT_ID;
  const isNewRegistration = clientId === DYNAMIC_CLIENT_ID;
  const redirectUri = new URL(CALLBACK_PATH, c.req.url).toString();

  const verifier = randomUrlSafe(32);
  const state = randomUrlSafe(24);
  const nonce = randomUrlSafe(24);
  await c.env.DB.prepare(
    "INSERT INTO auth_requests (state, device_id, verifier, nonce, client_id, redirect_uri, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(state, dev.id, verifier, nonce, clientId, redirectUri, Date.now()).run();
  // Housekeeping: abandoned attempts.
  await c.env.DB.prepare("DELETE FROM auth_requests WHERE created_at < ?").bind(Date.now() - AUTH_REQUEST_TTL_MS).run();

  const query: [string, string][] = [
    ["client_id", clientId],
    ["ext_agent_host_id", dev.host_id],
    ["response_type", "code"],
    ["redirect_uri", redirectUri],
    ["scope", SCOPE],
    ["resource", Endpoint.api],
    ["state", state],
    ["nonce", nonce],
    ["code_challenge_method", "S256"],
    ["code_challenge", await pkceChallenge(verifier)],
  ];
  if (isNewRegistration) {
    query.push(["agent_name_hint", "Ethrayi"]); // first registration only
  } else {
    if (dev.id_token_hint) query.push(["id_token_hint", dev.id_token_hint]);
    if (dev.email) query.push(["login_hint", dev.email]);
  }
  return c.redirect(`${Endpoint.authorize}?${query.map(([k, v]) => `${k}=${formEncode(v)}`).join("&")}`);
});

/** OpenAI sends the browser back here. Any failure lands on the sign-in screen with a message. */
auth.get("/callback", async (c) => {
  try {
    await completeSignIn(c);
    return c.redirect("/");
  } catch (error) {
    const message = error instanceof AuthError ? error.message
      : error instanceof Error ? `${MESSAGES.server} (${error.message})` : MESSAGES.server;
    return c.redirect(`/?auth_error=${encodeURIComponent(message)}`);
  }
});

async function completeSignIn(c: Context<AppEnv>): Promise<void> {
  const params = new URL(c.req.url).searchParams;
  const error = params.get("error");
  if (error) {
    const description = params.get("error_description");
    throw fail("denied", `Sign-in was cancelled or denied (${description ? `${error}: ${description}` : error}).`);
  }

  const state = params.get("state") ?? "";
  const dev = await device(c);
  const pending = await c.env.DB.prepare("SELECT * FROM auth_requests WHERE state = ?").bind(state)
    .first<{ device_id: string; verifier: string; nonce: string; client_id: string; redirect_uri: string; created_at: number }>();
  if (pending) await c.env.DB.prepare("DELETE FROM auth_requests WHERE state = ?").bind(state).run();
  if (!pending || pending.device_id !== dev.id || Date.now() - pending.created_at > AUTH_REQUEST_TTL_MS) {
    throw fail("state_mismatch");
  }

  const code = params.get("code");
  if (!code) throw fail("missing_code");

  const isNewRegistration = pending.client_id === DYNAMIC_CLIENT_ID;
  const issuedId = asString(params.get("client_id")) ?? (isNewRegistration ? undefined : pending.client_id);
  if (!issuedId || issuedId === DYNAMIC_CLIENT_ID) throw fail("no_client_id");

  const tokens = await postForm(Endpoint.token, {
    grant_type: "authorization_code",
    client_id: issuedId,
    code,
    code_verifier: pending.verifier,
    redirect_uri: pending.redirect_uri,
    resource: Endpoint.api,
  });
  const idToken = asString(tokens.id_token);
  if (!idToken) throw fail("server", "OpenAI didn't return an ID token.");

  const { payload } = await jwtVerify(idToken, jwks, { issuer: Endpoint.issuer, audience: issuedId, clockTolerance: 60 })
    .catch((e: Error) => { throw fail("server", `OpenAI's sign-in response couldn't be verified (${e.message}). Please try again.`); });
  if (payload.nonce !== pending.nonce) throw fail("server", "OpenAI's sign-in response couldn't be verified (nonce mismatch). Please try again.");
  const subject = payload.sub;
  if (!subject) throw fail("server", "OpenAI's sign-in response couldn't be verified (missing subject).");
  const email = asString(payload.email) ?? dev.email ?? null;

  // Perfy's account-mismatch rule: a client ID issued to one ChatGPT account is never reused by another.
  const owner = await c.env.DB.prepare("SELECT id FROM users WHERE client_id = ? AND id != ?").bind(issuedId, subject).first();
  if (owner && !c.env.CHATGPT_CLIENT_ID) throw fail("account_mismatch");

  const scopes = scopesOf(tokens.scope ?? params.get("scope"));
  const planAllowed = scopes.includes(PLAN_SCOPE);
  const expiresIn = typeof tokens.expires_in === "number" ? tokens.expires_in : 3600;
  const now = Date.now();
  const key = c.env.TOKEN_KEY;

  // Without plan access, keep the registration (so the next attempt reuses it) but no tokens.
  await c.env.DB.prepare(
    `INSERT INTO users (id, email, client_id, access_token, refresh_token, scopes, expires_at, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
     ON CONFLICT(id) DO UPDATE SET email = ?2, client_id = ?3, access_token = ?4, refresh_token = ?5,
       scopes = ?6, expires_at = ?7, updated_at = ?8`,
  ).bind(
    subject, email, issuedId,
    planAllowed ? await seal(key, asString(tokens.access_token)) : null,
    planAllowed ? await seal(key, asString(tokens.refresh_token)) : null,
    scopes.join(" "), planAllowed ? now + expiresIn * 1000 : null, now,
  ).run();
  await c.env.DB.prepare("UPDATE devices SET client_id = ?, email = ?, id_token_hint = ? WHERE id = ?")
    .bind(issuedId, email, idToken, dev.id).run();

  if (!planAllowed) throw fail("plan_not_authorized");

  const sid = randomUrlSafe(32);
  await c.env.DB.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(sid, subject, now, now + SESSION_DAYS * 86400_000).run();
  setCookie(c, SESSION_COOKIE, sid, cookieOptions(c, SESSION_DAYS));
}

/** Signs in with the user's own OpenAI API key. The key is checked against OpenAI once, then kept
 *  sealed with TOKEN_KEY; it never goes back to the browser. The same key always reaches the same
 *  account, so people, groups and history follow it between devices. */
auth.post("/apikey", async (c) => {
  const { key, provider: hint } = await c.req.json<{ key?: string; provider?: string }>().catch(() => ({ key: undefined, provider: undefined }));
  // Keys never contain whitespace; copying on a phone sometimes adds a space or line break.
  const trimmed = (key ?? "").replace(/\s+/g, "");
  if (trimmed.length < 20 || !/^[\x21-\x7e]+$/.test(trimmed)) {
    return c.json({ error: "That doesn't look like a complete API key. Copy the whole key and paste it again." }, 400);
  }

  // Ask the providers rather than trusting the key's shape: the one the user picked first, then the
  // likely ones by prefix (sk-ant- Claude, sk-or- OpenRouter, sk- OpenAI, AIza Gemini).
  const checks: Record<KeyKind, () => Promise<"ok" | "invalid" | "error">> = {
    gemini: () => checkGeminiKey(trimmed),
    api_key: async () => {
      const check = await fetch(`${Endpoint.api}/models`, { headers: { Authorization: `Bearer ${trimmed}` } });
      return check.ok ? "ok" : check.status === 401 || check.status === 403 ? "invalid" : "error";
    },
    anthropic: () => checkAnthropicKey(trimmed),
    openrouter: () => checkOpenRouterKey(trimmed),
  };
  const order = [...new Set<KeyKind>([...(hint && hint in checks ? [hint as KeyKind] : []), ...guessProvider(trimmed)])];
  let provider: KeyKind | null = null;
  let unreachable = false;
  for (const candidate of order) {
    const result = await checks[candidate]().catch(() => "error" as const);
    if (result === "ok") { provider = candidate; break; }
    if (result === "error") unreachable = true;
  }
  if (!provider) {
    return unreachable
      ? c.json({ error: "Couldn't check the key right now. Try again in a moment." }, 502)
      : c.json({ error: `${order.map((k) => PROVIDER_NAMES[k]).join(" and ")} didn't accept that key. Check you copied all of it, and picked the right provider.` }, 400);
  }

  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`ethrayi:${trimmed}`)));
  const userId = "key:" + [...digest.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const now = Date.now();
  const sealed = await seal(c.env.TOKEN_KEY, trimmed);
  await c.env.DB.prepare(
    `INSERT INTO users (id, email, client_id, access_token, refresh_token, scopes, expires_at, kind, created_at, updated_at)
     VALUES (?1, NULL, ?4, ?2, NULL, '', NULL, ?4, ?3, ?3)
     ON CONFLICT(id) DO UPDATE SET access_token = ?2, updated_at = ?3`,
  ).bind(userId, sealed, now, provider).run();

  await startSession(c, userId);
  return c.json({ ok: true });
});

/** Revokes the refresh token with OpenAI, drops the tokens, ends the session. The registration
 *  (client ID, email) stays on the device so signing back in reuses it. */
auth.post("/signout", async (c) => {
  await signOut(c);
  return c.json({ ok: true });
});

/** Forgets this browser's registration entirely so the next sign-in can pick any account. */
auth.post("/forget", async (c) => {
  await signOut(c);
  const id = getCookie(c, DEVICE_COOKIE);
  if (id) await c.env.DB.prepare("DELETE FROM devices WHERE id = ?").bind(id).run();
  deleteCookie(c, DEVICE_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

async function signOut(c: Context<AppEnv>): Promise<void> {
  const user = await currentUser(c);
  if (user && isApiKey(user)) {
    // Only this phone signs out. The key stays sealed with the account, so a passkey (or pasting the
    // same key) brings everything back, and other devices stay signed in.
    const sid = getCookie(c, SESSION_COOKIE);
    if (sid) await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sid).run();
  } else if (user) {
    const refresh = isApiKey(user) ? null : await open(c.env.TOKEN_KEY, user.refresh_token);
    if (refresh) {
      await postForm(Endpoint.revoke, { token: refresh, token_type_hint: "refresh_token", client_id: user.client_id }).catch(() => {});
    }
    await c.env.DB.prepare("UPDATE users SET access_token = NULL, refresh_token = NULL, expires_at = NULL, updated_at = ? WHERE id = ?")
      .bind(Date.now(), user.id).run();
    await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

// --- Access tokens -------------------------------------------------------------------------

/** A valid access token, refreshed if it expires within 90 seconds. Refresh tokens rotate, so the
 *  new one is saved together with the access token, scopes and expiry. */
export async function validAccessToken(env: Env, user: UserRow): Promise<string> {
  if (!hasSession(user)) throw fail("not_signed_in");
  if (isApiKey(user)) {
    const key = await open(env.TOKEN_KEY, user.access_token);
    if (!key) { await invalidateSession(env, user.id); throw fail("session_expired"); }
    return key;
  }
  if (!canUsePlan(user)) throw fail("plan_not_authorized");
  const access = await open(env.TOKEN_KEY, user.access_token);
  if (access && user.expires_at && user.expires_at - Date.now() > 90_000) return access;

  const refresh = await open(env.TOKEN_KEY, user.refresh_token);
  if (!refresh) { await invalidateSession(env, user.id); throw fail("session_expired"); }

  let tokens: Record<string, unknown>;
  try {
    tokens = await postForm(Endpoint.token, {
      grant_type: "refresh_token", client_id: user.client_id, refresh_token: refresh, resource: Endpoint.api,
    });
  } catch (error) {
    if (error instanceof TokenError && error.isFatalForSession) {
      await invalidateSession(env, user.id);
      throw fail("session_expired");
    }
    throw error;
  }

  const newAccess = asString(tokens.access_token);
  if (!newAccess) throw fail("server", "OpenAI didn't return a new access token.");
  const scopes = tokens.scope !== undefined ? scopesOf(tokens.scope).join(" ") : user.scopes;
  const expiresIn = typeof tokens.expires_in === "number" ? tokens.expires_in : 3600;
  const newRefresh = asString(tokens.refresh_token);

  user.access_token = await seal(env.TOKEN_KEY, newAccess);
  if (newRefresh) user.refresh_token = await seal(env.TOKEN_KEY, newRefresh);
  user.scopes = scopes;
  user.expires_at = Date.now() + expiresIn * 1000;
  await env.DB.prepare("UPDATE users SET access_token = ?, refresh_token = ?, scopes = ?, expires_at = ?, updated_at = ? WHERE id = ?")
    .bind(user.access_token, user.refresh_token, scopes, user.expires_at, Date.now(), user.id).run();

  if (!canUsePlan(user)) throw fail("plan_not_authorized");
  return newAccess;
}

/** OpenAI says the session is gone (revoked or disconnected from ChatGPT's settings). */
export async function invalidateSession(env: Env, userId: string): Promise<void> {
  await env.DB.prepare("UPDATE users SET access_token = NULL, refresh_token = NULL, expires_at = NULL WHERE id = ?").bind(userId).run();
  await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
}
