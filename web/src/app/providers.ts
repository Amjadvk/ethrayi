// The providers someone can bring their own key for, as the sign-in and Account screens show them.
// Gemini comes first and is the default: its key is free and it reads bills and voice alike.

import type { Me } from "./api";

export type ProviderId = "gemini" | "api_key" | "anthropic" | "openrouter";

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  /** Where to make a key. */
  keysUrl: string;
  keysSite: string;
  /** The button to press there. */
  createLabel: string;
  usageUrl: string;
  placeholder: string;
  note: string;
  /** Example model names, for the model field in Account. */
  models: string[];
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: "gemini", name: "Gemini", keysUrl: "https://aistudio.google.com/apikey", keysSite: "Google AI Studio", createLabel: "Create API key",
    usageUrl: "https://aistudio.google.com/usage", placeholder: "AIza…",
    note: "Free. Google may use what you send to improve its products on the free tier.",
    models: ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-flash-latest"],
  },
  {
    id: "api_key", name: "OpenAI", keysUrl: "https://platform.openai.com/api-keys", keysSite: "the OpenAI dashboard", createLabel: "Create new secret key",
    usageUrl: "https://platform.openai.com/usage", placeholder: "sk-…",
    note: "Paid per use on your OpenAI account.",
    models: ["gpt-5.1", "gpt-5-mini", "gpt-4.1"],
  },
  {
    id: "anthropic", name: "Claude", keysUrl: "https://console.anthropic.com/settings/keys", keysSite: "the Claude Console", createLabel: "Create Key",
    usageUrl: "https://console.anthropic.com/usage", placeholder: "sk-ant-…",
    note: "Paid per use on your Anthropic account. Voice orders use your phone's dictation.",
    models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  },
  {
    id: "openrouter", name: "OpenRouter", keysUrl: "https://openrouter.ai/settings/keys", keysSite: "OpenRouter", createLabel: "Create API Key",
    usageUrl: "https://openrouter.ai/activity", placeholder: "sk-or-…",
    note: "One key for many models, paid from your OpenRouter credits.",
    models: ["google/gemini-3.5-flash-lite", "anthropic/claude-sonnet-5.5", "openai/gpt-5-mini"],
  },
];

export const providerOf = (kind: Me["kind"]): ProviderInfo | null => PROVIDERS.find((p) => p.id === kind) ?? null;

/** Picks the provider a pasted key belongs to, from how it starts. */
export function detectProvider(key: string): ProviderId | null {
  const k = key.trim();
  if (k.startsWith("sk-ant-")) return "anthropic";
  if (k.startsWith("sk-or-")) return "openrouter";
  if (k.startsWith("sk-")) return "api_key";
  if (k.startsWith("AIza")) return "gemini";
  return null;
}
