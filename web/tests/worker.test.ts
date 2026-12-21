import { describe, expect, it } from "vitest";
import { formEncode, open, pkceChallenge, seal } from "../src/worker/crypto";
import { MATCH_SCHEMA, SCAN_INSTRUCTIONS, SCAN_SCHEMA, scanRequestText } from "../src/worker/scanPrompt";
import { isOwner } from "../src/worker/api";
import { guessProvider } from "../src/worker/providers";
import { VOICE_AUDIO_SCHEMA, VOICE_SCHEMA } from "../src/worker/voice";

describe("auth helpers", () => {
  it("computes the RFC 7636 S256 example", async () => {
    expect(await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
  it("form-encodes strictly", () => {
    expect(formEncode("openid offline_access")).toBe("openid%20offline_access");
    expect(formEncode("urn:uuid:a+b/c")).toBe("urn%3Auuid%3Aa%2Bb%2Fc");
  });
  it("seals and opens tokens, and refuses the wrong key", async () => {
    const randomKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    const key = randomKey();
    const sealed = await seal(key, "secret-token");
    expect(sealed).not.toContain("secret-token");
    expect(await open(key, sealed)).toBe("secret-token");
    expect(await open(randomKey(), sealed)).toBeNull();
  });
});

describe("bill reading request", () => {
  it("sends orders by person name, and typed text when there's no photo", () => {
    const text = scanRequestText({ text: "Biryani 1 260", orders: [{ id: "o1", person: "Sara", dish: "Biryani", quantity: 1 }] });
    expect(text).toContain("Biryani 1 260");
    expect(text).toContain('"person":"Sara"');
    expect(scanRequestText({ imageDataUrl: "data:image/jpeg;base64,x", orders: [] })).toContain("photo is attached");
  });

  it("asks only for reading and matching, never for a split", () => {
    expect(SCAN_INSTRUCTIONS).toContain("Do not compute splits");
    expect(SCAN_INSTRUCTIONS).toContain("integer number of paise");
  });

  it("has strict schemas: every object lists all its keys as required", () => {
    const walk = (node: any): void => {
      if (node?.type === "object") {
        expect(node.additionalProperties).toBe(false);
        expect([...node.required].sort()).toEqual(Object.keys(node.properties).sort());
        Object.values(node.properties).forEach(walk);
      }
      if (node?.type === "array") walk(node.items);
    };
    walk(SCAN_SCHEMA);
    walk(MATCH_SCHEMA);
    walk(VOICE_SCHEMA);
    walk(VOICE_AUDIO_SCHEMA);
  });
});

describe("whose data lives where", () => {
  const user = (id: string) => ({ id } as Parameters<typeof isOwner>[1]);
  const env = (owners?: string) => ({ OWNER_ACCOUNTS: owners } as Parameters<typeof isOwner>[0]);
  it("keeps only the listed accounts in the cloud", () => {
    expect(isOwner(env("key:aaa, key:bbb"), user("key:bbb"))).toBe(true);
    expect(isOwner(env("key:aaa"), user("key:zzz"))).toBe(false);
    expect(isOwner(env(undefined), user("key:aaa"))).toBe(false);
    expect(isOwner(env(""), user(""))).toBe(false);
  });
});

describe("bring your own key", () => {
  it("tries the right provider first from the key's prefix", () => {
    expect(guessProvider("sk-ant-api03-xyz")).toEqual(["anthropic"]);
    expect(guessProvider("sk-or-v1-xyz")).toEqual(["openrouter"]);
    expect(guessProvider("sk-proj-xyz")).toEqual(["api_key"]);
    expect(guessProvider("AIzaSyXYZ")).toEqual(["gemini"]);
    expect(guessProvider("something-else")).toHaveLength(4);
  });
});
