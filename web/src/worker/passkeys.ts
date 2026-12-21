// Sign in with Face ID (passkeys, WebAuthn). A passkey is registered from Account while signed in
// with a key, then signs this account back in on any phone that shares the iCloud Keychain. The
// account and its sealed API key are unchanged: a passkey is just another way to reach them.
// Note: WebAuthn refuses IP addresses, so on local dev this works on localhost, not 127.0.0.1.

import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { currentUser, hasSession, isApiKey, startSession } from "./auth";
import { base64Url, open, seal } from "./crypto";
import type { AppEnv } from "./env";

export const passkeys = new Hono<AppEnv>();

const CHALLENGE_COOKIE = "ethrayi_passkey";
const CHALLENGE_MS = 5 * 60 * 1000;

interface Pending { challenge: string; purpose: "register" | "signin"; userId?: string; expires: number }
interface PasskeyRow { id: string; user_id: string; public_key: string; counter: number; transports: string | null }

const site = (c: Context<AppEnv>) => { const url = new URL(c.req.url); return { rpID: url.hostname, origin: url.origin }; };

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The challenge rides in a sealed, short-lived cookie, so no table is needed for it. */
async function remember(c: Context<AppEnv>, pending: Pending) {
  const sealed = await seal(c.env.TOKEN_KEY, JSON.stringify(pending));
  setCookie(c, CHALLENGE_COOKIE, sealed!, {
    httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Strict", path: "/auth/passkey", maxAge: CHALLENGE_MS / 1000,
  });
}
async function recall(c: Context<AppEnv>, purpose: Pending["purpose"]): Promise<Pending | null> {
  const raw = await open(c.env.TOKEN_KEY, getCookie(c, CHALLENGE_COOKIE));
  deleteCookie(c, CHALLENGE_COOKIE, { path: "/auth/passkey" });
  const pending = raw ? (JSON.parse(raw) as Pending) : null;
  return pending && pending.purpose === purpose && pending.expires > Date.now() ? pending : null;
}

const EXPIRED = "That took too long. Try again.";

// --- Setting one up (signed in) ------------------------------------------------------------

passkeys.post("/register/options", async (c) => {
  const user = await currentUser(c);
  if (!user || !hasSession(user) || !isApiKey(user)) return c.json({ error: "Sign in with your key first." }, 401);
  const existing = await c.env.DB.prepare("SELECT id, transports FROM passkeys WHERE user_id = ?").bind(user.id)
    .all<{ id: string; transports: string | null }>();
  const options = await generateRegistrationOptions({
    rpName: "Ethrayi", rpID: site(c).rpID,
    userID: Uint8Array.from(new TextEncoder().encode(user.id)), userName: "Ethrayi", userDisplayName: "Ethrayi",
    attestationType: "none",
    excludeCredentials: existing.results.map((p) => ({ id: p.id, transports: p.transports ? JSON.parse(p.transports) : undefined })),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
  });
  await remember(c, { challenge: options.challenge, purpose: "register", userId: user.id, expires: Date.now() + CHALLENGE_MS });
  return c.json(options);
});

passkeys.post("/register", async (c) => {
  const user = await currentUser(c);
  const pending = await recall(c, "register");
  if (!user || !pending || pending.userId !== user.id) return c.json({ error: EXPIRED }, 400);
  const response = await c.req.json<RegistrationResponseJSON>();
  const { rpID, origin } = site(c);
  const result = await verifyRegistrationResponse({
    response, expectedChallenge: pending.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: false,
  }).catch(() => null);
  if (!result?.verified) return c.json({ error: "Face ID couldn't be set up. Try again." }, 400);
  const { credential } = result.registrationInfo;
  await c.env.DB.prepare(
    `INSERT INTO passkeys (id, user_id, public_key, counter, transports, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET user_id = excluded.user_id, public_key = excluded.public_key, counter = excluded.counter`,
  ).bind(credential.id, user.id, base64Url(credential.publicKey), credential.counter,
    credential.transports ? JSON.stringify(credential.transports) : null, Date.now()).run();
  return c.json({ ok: true });
});

// --- Signing in (signed out) ---------------------------------------------------------------

passkeys.post("/options", async (c) => {
  // No allowCredentials: the phone offers whichever Ethrayi passkey it holds (discoverable).
  const options = await generateAuthenticationOptions({ rpID: site(c).rpID, userVerification: "preferred" });
  await remember(c, { challenge: options.challenge, purpose: "signin", expires: Date.now() + CHALLENGE_MS });
  return c.json(options);
});

passkeys.post("/signin", async (c) => {
  const pending = await recall(c, "signin");
  if (!pending) return c.json({ error: EXPIRED }, 400);
  const response = await c.req.json<AuthenticationResponseJSON>();
  const row = await c.env.DB.prepare("SELECT * FROM passkeys WHERE id = ?").bind(response.id).first<PasskeyRow>();
  if (!row) return c.json({ error: "This phone's passkey isn't linked to an Ethrayi account any more. Sign in with your key, then set up Face ID again in Account." }, 400);
  const { rpID, origin } = site(c);
  const result = await verifyAuthenticationResponse({
    response, expectedChallenge: pending.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: false,
    credential: { id: row.id, publicKey: fromBase64Url(row.public_key), counter: row.counter, transports: row.transports ? JSON.parse(row.transports) : undefined },
  }).catch(() => null);
  if (!result?.verified) return c.json({ error: "Face ID sign-in didn't go through. Try again." }, 400);
  const user = await c.env.DB.prepare("SELECT access_token FROM users WHERE id = ?").bind(row.user_id).first<{ access_token: string | null }>();
  if (!user?.access_token) return c.json({ error: "Your account is here, but its key was removed. Paste the same key once to bring it back." }, 400);
  await c.env.DB.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?")
    .bind(result.authenticationInfo.newCounter, Date.now(), row.id).run();
  await startSession(c, row.user_id);
  return c.json({ ok: true });
});
