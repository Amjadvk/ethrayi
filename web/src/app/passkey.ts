// Face ID sign-in on the phone side. The options are fetched ahead of the tap, so the Face ID prompt
// opens straight from the tap: Safari only shows it from a fresh user gesture.

import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";

export const passkeysSupported = () => typeof window !== "undefined" && browserSupportsWebAuthn();

async function post<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST", credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(json.error ?? `Something went wrong (${response.status}).`);
  return json;
}

type Prepared = Promise<unknown> | null;
let signInOptions: Prepared = null;
let registerOptions: Prepared = null;

/** Errors surface on the tap, not here. */
export function prepareSignIn() { signInOptions = post("/auth/passkey/options"); signInOptions.catch(() => {}); }
export function prepareRegister() { registerOptions = post("/auth/passkey/register/options"); registerOptions.catch(() => {}); }

/** While a screen with the button is open: fetch the options now, again every 4 minutes (the server
 *  lets a challenge live 5), and again when the app comes back to the front, so a sign-in screen
 *  left open for hours still opens Face ID on the first tap. Returns the cleanup. */
export function keepPrepared(kind: "signin" | "register"): () => void {
  const prepare = kind === "signin" ? prepareSignIn : prepareRegister;
  prepare();
  const timer = setInterval(() => { if (!document.hidden) prepare(); }, 4 * 60 * 1000);
  const visible = () => { if (!document.hidden) prepare(); };
  document.addEventListener("visibilitychange", visible);
  return () => { clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
}

/** Why it didn't work, in words for the screen; null when it worked or the person cancelled. */
function explain(error: unknown, already?: string): string | null {
  const name = (error as Error)?.name;
  if (name === "NotAllowedError" || name === "AbortError") return null; // cancelled the Face ID sheet
  if (name === "InvalidStateError" && already) return already;
  if (error instanceof TypeError) return "Couldn't connect. Check your internet and try again.";
  return (error as Error)?.message || "That didn't work. Try again.";
}

/** Must run inside the tap. Resolves "ok", "cancelled", or a message. */
export async function signInWithPasskey(): Promise<"ok" | "cancelled" | string> {
  const pending = signInOptions ?? post("/auth/passkey/options");
  signInOptions = null;
  try {
    const optionsJSON = (await pending) as Parameters<typeof startAuthentication>[0]["optionsJSON"];
    const response = await startAuthentication({ optionsJSON });
    await post("/auth/passkey/signin", response);
    return "ok";
  } catch (error) {
    prepareSignIn(); // a challenge is single-use
    return explain(error) ?? "cancelled";
  }
}

/** Must run inside the tap. */
export async function addPasskey(): Promise<"ok" | "cancelled" | string> {
  const pending = registerOptions ?? post("/auth/passkey/register/options");
  registerOptions = null;
  try {
    const optionsJSON = (await pending) as Parameters<typeof startRegistration>[0]["optionsJSON"];
    const response = await startRegistration({ optionsJSON });
    await post("/auth/passkey/register", response);
    return "ok";
  } catch (error) {
    prepareRegister();
    return explain(error, "Face ID sign-in is already set up on this phone.") ?? "cancelled";
  }
}
