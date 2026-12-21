// Taking orders by voice. One tap starts listening; say "Sanu had a tea and two masala dosas, Najim
// had a biryani…", tap Done. The recording is read into who had what, names are matched to the
// people at the table and the people saved (shared/voice.ts), and a preview shows it all before
// anything changes: each person, whether they're known or new, and their dishes. Anything unsure is
// marked "Check" and fixed with a tap. Then straight to scanning the bill, or on to edit orders.

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { type BillSession } from "../../shared/model";
import { addDish, buildVoicePlan, matchName, nameScore, targetKey, titleCase, type VoiceEntry, type VoiceReply, type VoiceTarget } from "../../shared/voice";
import { api, ApiError } from "../api";
import { haptic } from "../components/feedback";
import { Avatar, Icon, NavButton, noAutocorrect, Notice, Sheet, Stepper } from "../components/ui";
import type { Dictation } from "../dictation";
import type { Recorder } from "../recorder";
import { chime, pop } from "../sound";
import { useStore } from "../store";

type Phase = "recording" | "working" | "preview" | "error";
export type VoiceNext = "scan" | "edit" | "match";

export function VoiceOrdersSheet({ open, recorder, dictation, session, hasBill = false, onClose, onApply }: {
  open: boolean; recorder: Recorder; dictation: Dictation; session: BillSession; /** The bill is in: orders go onto it. */ hasBill?: boolean; onClose: () => void;
  onApply: (entries: VoiceEntry[], next: VoiceNext) => Promise<void>;
}) {
  const store = useStore();
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState<Phase>("recording");
  const [entries, setEntries] = useState<VoiceEntry[]>([]);
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null); // entry whose "who is this?" is open
  const [typed, setTyped] = useState("");
  const [applying, setApplying] = useState(false);

  // Fresh each time the sheet opens.
  useEffect(() => {
    if (!open) return;
    setEntries([]); setTranscript(""); setError(null); setPicking(null); setApplying(false);
    setPhase("recording");
  }, [open]);
  // Keys that can't hear audio (Claude) use the phone's own dictation instead of a recording.
  const dictating = store.me.voice === "dictation";
  const unavailable = dictating ? !dictation.supported : recorder.state === "unsupported";
  const denied = dictating ? dictation.state === "denied" : recorder.state === "denied";
  const failed = !dictating && recorder.state === "failed";
  useEffect(() => {
    if (!open || phase !== "recording") return;
    if (failed) { setError(`The microphone didn't start. Tap Try again. (${recorder.failure ?? "no reason given"})`); setPhase("error"); }
    else if (denied) { setError("The microphone is off for Ethrayi. Allow it for this site in Settings, then try again."); setPhase("error"); }
    else if (unavailable) {
      setError(dictating ? "This phone can't take dictation here. Voice orders work with a Gemini, OpenAI or OpenRouter key, or type the orders." : `This browser can't record here (${[!("mediaDevices" in navigator) && "no microphone access", typeof MediaRecorder === "undefined" && "no recorder"].filter(Boolean).join(", ") || "it said so when the app opened"}). Type the orders instead.`);
      setPhase("error");
    }
  }, [open, phase, denied, failed, unavailable, dictating, recorder.failure]);

  const you = store.you;
  const seated = useMemo(() => session.participants.map((p) => ({ id: p.id, name: p.name })), [session.participants]);
  const seatedPeople = new Set(session.participants.map((p) => p.personId).filter(Boolean));
  const saved = useMemo(() => store.people.filter((p) => !seatedPeople.has(p.id)).map((p) => ({ id: p.id, name: p.name })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.people, session.participants]);
  const me = { seatedId: session.participants.find((p) => you && p.personId === you.id)?.id, savedId: you?.id };
  const candidates = [...seated.map((c) => ({ id: `seated:${c.id}`, name: c.name })), ...saved.map((c) => ({ id: `saved:${c.id}`, name: c.name }))];

  const describe = (t: VoiceTarget, index: number) => {
    if (t.kind === "seated") {
      const p = session.participants.find((x) => x.id === t.id);
      const isYou = !!p && !!you && p.personId === you.id;
      return { name: isYou ? "You" : p?.name ?? "Someone", avatar: p?.name ?? "?", you: isYou, colorIndex: p?.colorIndex ?? 0, badge: "At the table" };
    }
    if (t.kind === "saved") {
      const p = store.people.find((x) => x.id === t.id);
      const isYou = !!you && t.id === you.id;
      return { name: isYou ? "You" : p?.name ?? "Someone", avatar: p?.name ?? "?", you: isYou, colorIndex: p?.colorIndex ?? 0, badge: "Saved" };
    }
    return { name: t.name, avatar: t.name, you: false, colorIndex: (session.participants.length + index) % 8, badge: "New person" };
  };

  const done = async () => {
    setPhase("working");
    const heard = dictating ? { text: await dictation.stop() } : { audio: await recorder.stop() };
    if (!("text" in heard ? heard.text : heard.audio)) { setError(`Didn't catch anything. Try again, a little closer to the phone.${dictating ? "" : ` (${recorder.lastInfo()})`}`); setPhase("error"); return; }
    try {
      const reply = await api<VoiceReply>("/api/voice", {
        body: { ...heard, people: [...new Set([...seated, ...saved].map((c) => c.name))], dishes: store.dishSuggestions("", 40), me: you?.name ?? null },
        signal: AbortSignal.timeout(90_000),
      });
      const plan = buildVoicePlan(reply.orders, seated, saved, me);
      if (plan.length === 0 && entries.length === 0) {
        setTranscript(reply.transcript);
        setError("Couldn't make out who had what. Try saying each name, then their dishes.");
        setPhase("error");
        return;
      }
      setTranscript((t) => (t ? `${t} ${reply.transcript}` : reply.transcript));
      setEntries((list) => merge(list, plan));
      setPhase("preview");
      chime(); haptic();
    } catch (e) {
      setError((e as ApiError).message);
      setPhase("error");
    }
  };

  /** Must run inside the tap: iOS only starts the microphone from a gesture. */
  const listenAgain = () => { setError(null); setPicking(null); if (dictating) dictation.start(); else void recorder.start(); setPhase("recording"); haptic(); };

  const retarget = (key: string, target: VoiceTarget) => {
    haptic(); pop(1.05);
    setEntries((list) => {
      const entry = list.find((e) => e.key === key);
      if (!entry) return list;
      const newKey = targetKey(target);
      const others = list.filter((e) => e.key !== key);
      const into = others.find((e) => e.key === newKey);
      if (into) { // that person is already in the list: their dishes come together
        const dishes = into.dishes.map((d) => ({ ...d }));
        entry.dishes.forEach((d) => addDish(dishes, d));
        return others.map((e) => (e === into ? { ...e, dishes, sure: true } : e));
      }
      return list.map((e) => (e.key === key ? { ...e, key: newKey, target, sure: true } : e));
    });
    setPicking(null); setTyped("");
  };
  const fromTyped = (key: string) => {
    const name = titleCase(typed);
    if (!name) return;
    const match = matchName(name, candidates);
    if (match && match.score === 1) {
      const [kind, ...rest] = match.id.split(":");
      retarget(key, { kind: kind as "seated" | "saved", id: rest.join(":") });
    } else retarget(key, { kind: "new", name });
  };
  const setQuantity = (key: string, dish: string, quantity: number) => setEntries((list) => list.map((e) => (e.key !== key ? e
    : { ...e, dishes: quantity <= 0 ? e.dishes.filter((d) => d.dish !== dish) : e.dishes.map((d) => (d.dish === dish ? { ...d, quantity } : d)) })));
  const remove = (key: string) => { haptic(); setEntries((list) => list.filter((e) => e.key !== key)); };

  const apply = async (next: VoiceNext) => {
    setApplying(true);
    try { await onApply(entries.filter((e) => e.dishes.length > 0), next); }
    catch (e) { setError((e as ApiError).message); }
    finally { setApplying(false); }
  };
  const close = () => { recorder.cancel(); dictation.cancel(); onClose(); };
  const unsure = entries.filter((e) => !e.sure).length;
  const seconds = Math.floor(recorder.elapsed / 1000);

  const actions = phase === "preview" && (
    <div className="voice-actions">
      <motion.button type="button" className="btn primary lg block" whileTap={{ scale: 0.97 }} disabled={applying || entries.every((e) => e.dishes.length === 0)} onClick={() => void apply(hasBill ? "match" : "scan")}>
        {applying ? <span className="spinner" /> : <Icon name={hasBill ? "checkCircle" : "camera"} weight="fill" />}{hasBill ? "Add to the bill" : "Scan the bill"}
      </motion.button>
      <div className="row-flex">
        <button type="button" className="btn tinted grow" disabled={applying} onClick={listenAgain}><Icon name="mic" />Say more</button>
        {!hasBill && <button type="button" className="btn tinted grow" disabled={applying || entries.length === 0} onClick={() => void apply("edit")}><Icon name="pencil" />Edit orders</button>}
      </div>
    </div>
  );

  return (
    <Sheet open={open} title="Say the orders" onDismiss={close} left={<NavButton onClick={close}>Cancel</NavButton>} footer={actions}>
      <AnimatePresence mode="wait" initial={false}>
        {phase === "recording" && (
          <motion.div key="rec" className="voice-rec" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className={`voice-orb${reduce ? " still" : ""}`} style={{ ["--level" as string]: (dictating ? 0 : recorder.level).toFixed(3) }} aria-hidden>
              <span className="ring" /><span className="ring two" />
              <span className="core"><Icon name="mic" weight="fill" /></span>
            </div>
            {!dictating && <div className="voice-time num" aria-live="off">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</div>}
            <p className="voice-hint">Say each name, then what they had.</p>
            {dictating && dictation.text
              ? <p className="voice-example live">{dictation.text}</p>
              : <p className="voice-example">“Sanu had a tea and two masala dosas. Najim and Divin shared a biryani…”</p>}
            <motion.button type="button" className="btn primary lg block" whileTap={{ scale: 0.97 }} onClick={() => void done()}>
              <Icon name="stop" weight="fill" />Done
            </motion.button>
          </motion.div>
        )}

        {phase === "working" && (
          <motion.div key="work" className="voice-working" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <span className="spinner" />
            <p className="t-headline">Getting the orders</p>
            <p className="t-sub c2">Listening back, and working out who had what.</p>
          </motion.div>
        )}

        {phase === "error" && (
          <motion.div key="err" className="voice-working" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Notice tone="error">{error}</Notice>
            {transcript && <p className="voice-transcript">Heard: “{transcript}”</p>}
            {!denied && !unavailable && (
              <button type="button" className="btn primary lg block" onClick={listenAgain}><Icon name="mic" weight="fill" />Try again</button>
            )}
          </motion.div>
        )}

        {phase === "preview" && (
          <motion.div key="preview" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <details className="voice-transcript-box">
              <summary>Heard: “{transcript}”</summary>
              <p>{transcript}</p>
            </details>
            {unsure > 0 && <div className="mb-3"><Notice>Check the {unsure === 1 ? "name" : `${unsure} names`} marked below: tap to pick who it is.</Notice></div>}
            {error && <div className="mb-3"><Notice tone="error">{error}</Notice></div>}

            <div className="voice-people">
              <AnimatePresence initial={false}>
                {entries.map((entry, index) => {
                  const d = describe(entry.target, index);
                  const ranked = candidates.map((c, i) => ({ id: c.id, score: nameScore(entry.heard, c.name), i }))
                    .sort((a, b) => b.score - a.score || a.i - b.i).slice(0, 8);
                  return (
                    <motion.section key={entry.key} layout className="card voice-person" initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }}>
                      <div className="row-flex">
                        <button type="button" className="plain-button voice-who" aria-expanded={picking === entry.key} onClick={() => { setPicking(picking === entry.key ? null : entry.key); setTyped(""); }}>
                          <Avatar name={d.avatar} colorIndex={d.colorIndex} size={40} you={d.you} />
                          <span className="grow">
                            <span className="voice-name truncate">{d.name}</span>
                            <span className="voice-badges">
                              <span className={`badge${entry.target.kind === "new" ? " brand" : ""}`}>{d.badge}</span>
                              {!entry.sure && <span className="badge warn">Check</span>}
                              {nameScore(entry.heard, d.name) < 1 && d.name !== "You" && <span className="t-foot c2 truncate">heard “{entry.heard}”</span>}
                            </span>
                          </span>
                          <Icon name={picking === entry.key ? "chevronUp" : "chevronDown"} size={16} />
                        </button>
                        <button type="button" className="icon-btn" aria-label={`Remove ${d.name}`} onClick={() => remove(entry.key)}><Icon name="x" /></button>
                      </div>

                      <AnimatePresence initial={false}>
                        {picking === entry.key && (
                          <motion.div className="voice-pick" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                            <p className="t-foot c2 lead">Who is “{entry.heard}”?</p>
                            <div className="chips">
                              {ranked.map((c) => {
                                const [kind, ...rest] = c.id.split(":");
                                const target = { kind: kind as "seated" | "saved", id: rest.join(":") };
                                const info = describe(target, index);
                                return (
                                  <button key={c.id} type="button" className={`chip${c.id === entry.key ? " on" : ""}`} aria-pressed={c.id === entry.key} onClick={() => retarget(entry.key, target)}>
                                    <Avatar name={info.avatar} colorIndex={info.colorIndex} size={26} />{info.name}
                                  </button>
                                );
                              })}
                              {entry.target.kind !== "new" && (
                                <button type="button" className="chip text" onClick={() => retarget(entry.key, { kind: "new", name: titleCase(entry.heard) })}>
                                  <Icon name="personPlus" size={16} />New: {titleCase(entry.heard)}
                                </button>
                              )}
                            </div>
                            <form className="dish-input mt-3" onSubmit={(e) => { e.preventDefault(); fromTyped(entry.key); }}>
                              <Icon name="pencil" />
                              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type the name" aria-label="Type the name"
                                autoCapitalize="words" autoComplete="off" {...noAutocorrect} enterKeyHint="done" />
                              {typed.trim() && <button type="submit">Use</button>}
                            </form>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <div className="voice-dishes">
                        {entry.dishes.map((dish) => (
                          <div key={dish.dish} className="row-flex voice-dish">
                            <span className="grow">
                              <span className="fw-bold">{dish.dish}</span>
                              {dish.shared && <span className="t-foot c2"> · shared</span>}
                            </span>
                            <span className="num c2 x">×{dish.quantity}</span>
                            <Stepper value={dish.quantity} min={0} max={30} label={`${dish.dish} quantity`} onChange={(q) => setQuantity(entry.key, dish.dish, q)} />
                          </div>
                        ))}
                        {entry.dishes.length === 0 && <p className="t-sub c3 mt-2">No dishes. Remove them, or say more.</p>}
                      </div>
                    </motion.section>
                  );
                })}
              </AnimatePresence>
            </div>

          </motion.div>
        )}
      </AnimatePresence>
    </Sheet>
  );
}

/** A second recording adds to the first: same person, dishes add up. */
function merge(list: VoiceEntry[], more: VoiceEntry[]): VoiceEntry[] {
  const out = list.map((e) => ({ ...e, dishes: e.dishes.map((d) => ({ ...d })) }));
  for (const entry of more) {
    const same = out.find((e) => e.key === entry.key);
    if (same) { entry.dishes.forEach((d) => addDish(same.dishes, d)); same.sure &&= entry.sure; }
    else out.push(entry);
  }
  return out;
}
