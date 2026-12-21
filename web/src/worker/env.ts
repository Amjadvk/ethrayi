export interface Env {
  DB: D1Database;
  /** Workers AI: the backup bill reader (src/worker/backup.ts). */
  AI?: Ai;
  ASSETS: Fetcher;
  /** base64 of 32 random bytes; encrypts ChatGPT tokens at rest. */
  TOKEN_KEY: string;
  /** Empty → dynamic registration (works on 127.0.0.1). Set once OpenAI issues one for the site. */
  CHATGPT_CLIENT_ID: string;
  /** For API-key accounts with no model chosen: the first of these the key can use. */
  OPENAI_MODELS: string;
  /** Model for Gemini-key accounts. */
  GEMINI_MODEL: string;
  /** Account ids (comma-separated) whose people, groups and history live in this Cloudflare D1, and
   *  who get the Whisper voice reader and the backup reader. Everyone else keeps their data on their
   *  phone and runs every AI call on their own key. An account id is a hash of the key (auth.ts). */
  OWNER_ACCOUNTS?: string;
}

export interface UserRow {
  id: string;
  email: string | null;
  client_id: string;
  access_token: string | null;
  refresh_token: string | null;
  scopes: string;
  expires_at: number | null;
  model: string | null;
  /** "chatgpt" (Sign in with ChatGPT), or the provider of the user's own key: "api_key" (OpenAI),
   *  "gemini", "anthropic" (Claude) or "openrouter". */
  kind: "chatgpt" | "api_key" | "gemini" | "anthropic" | "openrouter";
  me_person_id: string | null;
}

export type AppEnv = { Bindings: Env; Variables: { user: UserRow } };
