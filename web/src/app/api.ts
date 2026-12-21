export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public manageUsage = false) { super(message); }
}

/** Fired when any call finds the session gone, so the app can show sign-in. */
export const signedOutEvent = "ethrayi:signed-out";

export async function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      signal: init.signal,
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "same-origin",
    });
  } catch (error) {
    const name = (error as Error)?.name;
    if (name === "AbortError") throw new ApiError("Cancelled.", 0, "cancelled");
    if (name === "TimeoutError") throw new ApiError("Reading the bill took too long. Try again — a closer, flatter photo reads faster.", 0, "timeout");
    throw new ApiError("Couldn't connect. Check your internet and try again.", 0, "offline");
  }
  const json = (await response.json().catch(() => ({}))) as { error?: string; code?: string; manageUsage?: boolean };
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(signedOutEvent));
    throw new ApiError(json.error ?? `Something went wrong (${response.status}).`, response.status, json.code, json.manageUsage === true);
  }
  return json as T;
}

export interface Me {
  email: string | null; model: string | null; canUsePlan: boolean;
  kind: "chatgpt" | "api_key" | "gemini" | "anthropic" | "openrouter";
  mePersonId: string | null;
  /** A hash of the key, never the key. Names this account's on-phone data. */
  account: string;
  /** "cloud": people and history on the server (the owner). "device": on this phone only. */
  storage: "cloud" | "device";
  /** How voice orders reach the reader: the recording, or the phone's own dictation. */
  voice: "audio" | "dictation";
  /** The model used when none is picked. */
  defaultModel: string;
  /** Face ID passkeys that can sign this account in. */
  passkeys?: number;
}
