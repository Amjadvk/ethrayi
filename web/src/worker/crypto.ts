const encoder = new TextEncoder();

export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function randomUrlSafe(byteCount: number): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(byteCount)));
}

/** PKCE S256 challenge for a verifier. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(verifier));
  return base64Url(new Uint8Array(digest));
}

/** Strict form encoding, matching Perfy's: only unreserved characters pass through. */
export function formEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

// --- Tokens at rest: AES-GCM with TOKEN_KEY -------------------------------------------------

const keyCache = new Map<string, Promise<CryptoKey>>();

function tokenKey(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error("TOKEN_KEY is not set. See web/README.md.");
  let key = keyCache.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", fromBase64(secret), "AES-GCM", false, ["encrypt", "decrypt"]);
    keyCache.set(secret, key);
  }
  return key;
}

export async function seal(secret: string, plain: string | null | undefined): Promise<string | null> {
  if (plain == null) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await tokenKey(secret), encoder.encode(plain));
  return `${base64Url(iv)}.${base64Url(new Uint8Array(cipher))}`;
}

export async function open(secret: string, sealed: string | null | undefined): Promise<string | null> {
  if (!sealed) return null;
  const [iv, body] = sealed.split(".");
  if (!iv || !body) return null;
  const decode = (s: string) => fromBase64(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(iv) }, await tokenKey(secret), decode(body));
    return new TextDecoder().decode(plain);
  } catch {
    return null; // key rotated or row tampered with: treat as signed out
  }
}
