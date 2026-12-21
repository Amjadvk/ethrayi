import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Icon, noAutocorrect } from "../components/ui";
import { useStore } from "../store";

export const SKIPPED_NAME_KEY = "ethrayi.skippedName";
export const introKey = (account: string) => `ethrayi.phoneIntro.${account}`;

const installed = () =>
  window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

/** After connecting a key: your name (once, so you're at every table), then, for anyone whose
 *  data lives on their phone, where it's kept and why the Home Screen matters. */
export function Onboarding({ askName, showIntro, onDone }: { askName: boolean; showIntro: boolean; onDone: () => void }) {
  const store = useStore();
  const [step, setStep] = useState<"name" | "intro">(askName ? "name" : "intro");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const next = () => { if (step === "name" && showIntro) setStep("intro"); else finish(); };
  const finish = () => { if (showIntro) { try { localStorage.setItem(introKey(store.me.account), "1"); } catch { /* private mode */ } } onDone(); };
  const save = async () => {
    if (!name.trim()) return;
    setBusy(true); setError(null);
    try { await store.setYou(name); setBusy(false); next(); }
    catch { setError("Couldn't save that. Check your connection and try again."); setBusy(false); }
  };
  const skip = () => { try { localStorage.setItem(SKIPPED_NAME_KEY, "1"); } catch { /* private mode */ } next(); };

  return (
    <main className="onboard">
      <AnimatePresence mode="wait" initial={false}>
        {step === "name" ? (
          <motion.form key="name" className="onboard-inner" onSubmit={(e) => { e.preventDefault(); void save(); }}
            initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -30 }} transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}>
            <span className="glyph"><Icon name="person" weight="bold" /></span>
            <h1 className="t-large">What should we call you?</h1>
            <p className="c2 t-body mt-2 mb-6">You'll be at the table in every split, so you never have to add yourself.</p>
            <label className="sr-only" htmlFor="name">Your name</label>
            <input id="name" className="field big" autoFocus placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)}
              autoCapitalize="words" autoComplete="given-name" {...noAutocorrect} enterKeyHint="done" />
            {error && <p className="t-foot red mt-2">{error}</p>}
            <div className="stack-2 mt-4">
              <button type="submit" className="btn primary lg block" disabled={busy || !name.trim()}>Continue</button>
              <button type="button" className="btn plain block" onClick={skip}>Skip for now</button>
            </div>
          </motion.form>
        ) : (
          <motion.div key="intro" className="onboard-inner"
            initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}>
            <span className="glyph"><Icon name="lock" weight="fill" /></span>
            <h1 className="t-large">Your bills stay on this phone</h1>
            <p className="c2 t-body mt-2 mb-6">Your people, groups and history are saved here, not on any server. Bills are read with your own key.</p>
            {!installed() && (
              <div className="card pad-lg stack">
                <h2 className="t-headline">Add Ethrayi to your Home Screen</h2>
                <p className="t-sub c2">It opens full-screen like an app, and iPhone keeps its data safe. Safari can clear data for websites you don't open for a while.</p>
                <ol className="steps">
                  <li><span>Tap <strong>Share</strong> <Icon name="share" size={16} /> in Safari.</span></li>
                  <li><span>Choose <strong>Add to Home Screen</strong>.</span></li>
                  <li><span>Open Ethrayi from your Home Screen.</span></li>
                </ol>
              </div>
            )}
            <p className="t-foot c2 mt-4">To keep a copy or move to a new phone, use Account › Export backup.</p>
            <button type="button" className="btn primary lg block mt-6" onClick={finish}>Start splitting</button>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
