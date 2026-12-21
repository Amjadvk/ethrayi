import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { Icon, Notice, noAutocorrect } from "../components/ui";
import { keepPrepared, passkeysSupported, signInWithPasskey } from "../passkey";
import { detectProvider, PROVIDERS, type ProviderId } from "../providers";

/** First run, in two short steps: what Ethrayi is, then connecting an AI key (Gemini by default,
 *  any other provider one tap away). No ChatGPT sign-in button (Amjad, 2026-10-27): it only ever worked on
 *  127.0.0.1; the server routes stay for when OpenAI issues a client ID. */
export function SignIn({ error }: { error: string | null }) {
  const [step, setStep] = useState<"welcome" | "key">("welcome");
  const [provider, setProvider] = useState<ProviderId>("gemini");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const info = PROVIDERS.find((p) => p.id === provider)!;
  const [faceId] = useState(passkeysSupported);
  const [faceBusy, setFaceBusy] = useState(false);
  const [faceError, setFaceError] = useState<string | null>(null);
  useEffect(() => (faceId ? keepPrepared("signin") : undefined), [faceId]);

  /** Must run inside the tap. A passkey finds the account, whose key is already stored. */
  const faceSignIn = async () => {
    setFaceBusy(true); setFaceError(null);
    const result = await signInWithPasskey();
    if (result === "ok") { location.replace("/"); return; }
    if (result !== "cancelled") setFaceError(result);
    setFaceBusy(false);
  };

  /** A pasted key that plainly belongs to another provider switches the picker to it. */
  const onKey = (value: string) => {
    setKey(value); setKeyError(null);
    const detected = detectProvider(value);
    if (detected) setProvider(detected);
  };
  const paste = async () => {
    try { onKey((await navigator.clipboard.readText()).trim()); }
    catch { setKeyError("Couldn't read the clipboard. Press and hold in the field, then tap Paste."); }
  };

  const submit = async () => {
    setBusy(true); setKeyError(null);
    try {
      const response = await fetch("/auth/apikey", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, provider }),
      });
      if (response.ok) { location.replace("/"); return; }
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      setKeyError(json.error ?? "That key couldn't be used. Try again.");
    } catch {
      setKeyError("Couldn't connect. Check your internet and try again.");
    }
    setBusy(false);
  };

  return (
    <main className="onboard">
      <div className="onboard-inner">
        <AnimatePresence mode="wait" initial={false}>
          {step === "welcome" ? (
            <motion.div key="welcome" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -30 }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}>
              <motion.img className="welcome-art" src="/art/welcome.webp" alt="" initial={{ scale: 0.92, rotate: -3 }} animate={{ scale: 1, rotate: 0 }}
                transition={{ type: "spring", stiffness: 160, damping: 14 }} />
              <h1 className="welcome-title">Eat together.<br /><span className="grad">Split in seconds.</span></h1>
              <p className="welcome-sub">Note who's having what, snap the bill, and everyone sees what they owe, to the paisa.</p>
              {error && <div className="mb-4"><Notice tone="error">{error}</Notice></div>}
              <div className="stack">
                <motion.button type="button" className="btn primary lg block" whileTap={{ scale: 0.97 }} onClick={() => setStep("key")}>
                  Get started<Icon name="chevronRight" weight="bold" />
                </motion.button>
                {faceId && (
                  <motion.button type="button" className="btn tinted lg block" whileTap={{ scale: 0.97 }} disabled={faceBusy} onClick={() => void faceSignIn()}>
                    {faceBusy ? <><span className="spinner" />Signing in…</> : <><Icon name="faceId" />Sign in with Face ID</>}
                  </motion.button>
                )}
                {faceError && <Notice tone="error">{faceError}</Notice>}
              </div>
            </motion.div>
          ) : (
            <motion.form key="key" className="card pad-lg stack-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}
              initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}>
              <div className="stack-1">
                <h2 className="t-title">{provider === "gemini" ? "Connect a free Gemini key" : `Connect your ${info.name} key`}</h2>
                <p className="c2 t-sub">Ethrayi reads bills and voice orders with your own key. About 30 seconds, once.</p>
              </div>

              <div className="provider-pick" role="radiogroup" aria-label="AI provider">
                {PROVIDERS.map((p) => (
                  <button key={p.id} type="button" role="radio" aria-checked={p.id === provider} className={`chip text${p.id === provider ? " on" : " soft"}`}
                    onClick={() => { setProvider(p.id); setKeyError(null); }}>{p.name}</button>
                ))}
              </div>

              <ol className="steps">
                <li><span>Open <a href={info.keysUrl} target="_blank" rel="noreferrer"><strong>{info.keysSite}</strong></a> and sign in.</span></li>
                <li><span>Tap <strong>{info.createLabel}</strong>, then copy it.</span></li>
                <li><span>Come back and paste it below.</span></li>
              </ol>
              <a className="btn tinted block" href={info.keysUrl} target="_blank" rel="noreferrer">
                {provider === "gemini" ? "Get a free key" : `Open ${info.keysSite}`}<Icon name="external" />
              </a>
              <label className="sr-only" htmlFor="key">API key</label>
              <div className="field-wrap">
                <input id="key" className="field with-action" type="password" autoComplete="off" placeholder={`Paste your key (${info.placeholder})`} value={key}
                  onChange={(e) => onKey(e.target.value)} {...noAutocorrect} autoCapitalize="off" />
                <button type="button" className="btn sm tinted field-action" onClick={paste}>Paste</button>
              </div>
              {keyError && <Notice tone="error">{keyError}</Notice>}
              <button type="submit" className="btn primary lg block" disabled={busy || key.trim().length < 20}>
                {busy ? <><span className="spinner" />Checking…</> : "Continue"}
              </button>
              <p className="t-foot c2">{info.note} The key is stored encrypted and never shown again. You can change the model later in Account.</p>
              <button type="button" className="btn plain block" onClick={() => setStep("welcome")}>Back</button>
            </motion.form>
          )}
        </AnimatePresence>
      </div>

    </main>
  );
}
