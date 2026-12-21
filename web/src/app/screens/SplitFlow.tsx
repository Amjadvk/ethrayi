// One split, start to finish: (optionally) who ordered what → the split → done. Each step has one
// primary action. Finishing seals the split into History as a read-only record.

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { displayVenue, participantFrom, uid, type BillSession, type Participant, type Stage } from "../../shared/model";
import { normalName, type VoiceEntry } from "../../shared/voice";
import { applyMatches, installReceipt, receiptFrom, type MatchSuggestion, type OrderMatch } from "../../shared/scan";
import type { ScanRequestBody } from "../../shared/types";
import { api, ApiError } from "../api";
import { BillCapture, ManualEntrySheet, usePhotoPicker, type CaptureSource } from "../components/BillCapture";
import { Alert, Icon, Menu, NavButton, Notice, Screen } from "../components/ui";
import { useVoiceInput } from "../voiceInput";
import { useStore } from "../store";
import { VoiceOrdersSheet, type VoiceNext } from "./VoiceOrders";
import { MicButton } from "../components/MicButton";
import { OrderStep } from "./OrderStep";
import { PeopleStep } from "./PeopleStep";
import { haptic } from "../components/feedback";
import { preloadSfx } from "../sound";
import { newlyEarned, progressOf, type EarnedBadge } from "../../shared/achievements";
import { MatchSheet } from "./SplitSheets";
import { SplitStep, TotalsBar } from "./SplitStep";
import { SummaryView } from "./Summary";

export function SplitFlow() {
  const store = useStore();
  const navigate = useNavigate();
  const flow = store.flow;
  const [capture, setCapture] = useState<CaptureSource | null>(null);
  const [typing, setTyping] = useState(false);
  /** Uncertain matches still waiting for a yes or no, and whether that sheet is showing. */
  const [pending, setPending] = useState<MatchSuggestion[]>([]);
  const [matchesOpen, setMatchesOpen] = useState(false);
  const [abandonOpen, setAbandonOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [rematching, setRematching] = useState(false);
  const voice = useVoiceInput();
  const location = useLocation();
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [newBadges, setNewBadges] = useState<EarnedBadge[]>([]);
  useEffect(() => { preloadSfx(); }, []); // the finale's sounds, ready before they're needed
  const [recapKey, setRecapKey] = useState(0); // bumped after voice orders, so the order step opens on its recap
  // Home's "Say orders" starts listening in its own tap and lands here with the sheet to open.
  useEffect(() => {
    if ((location.state as { voice?: boolean } | null)?.voice) { setVoiceOpen(true); navigate(".", { replace: true, state: null }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { updateFlow } = store;
  const update = useCallback((change: (s: BillSession) => BillSession) =>
    updateFlow((f) => ({ ...f, session: { ...change(f.session), updatedAt: Date.now() } })), [updateFlow]);
  const photos = usePhotoPicker((image) => setCapture({ mode: "image", image }), setError);

  const orders = useMemo<ScanRequestBody["orders"]>(() => {
    if (!flow) return [];
    const names = new Map(flow.session.participants.map((p) => [p.id, p.name]));
    return flow.session.preOrders.map((o) => ({ id: o.id, person: names.get(o.participantId) ?? "", dish: o.name, quantity: o.quantity }));
  }, [flow]);

  if (!flow) return <Navigate to="/" replace />;
  const { session, step, startsAtReview } = flow;
  const setStep = (next: Stage) => { store.setFlow({ ...flow, step: next }); window.scrollTo({ top: 0 }); };
  const exit = () => { store.setFlow(null); navigate("/"); };

  const apply = (reply: Parameters<typeof receiptFrom>[0], rawText: string) => {
    const result = installReceipt(session, receiptFrom(reply, rawText), reply.matches);
    store.setFlow({ ...flow, session: result.session, step: "review" });
    setPending(result.needsConfirmation);
    setMatchesOpen(result.needsConfirmation.length > 0);
    setCapture(null);
    window.scrollTo({ top: 0 });
  };

  /** Maps the orders onto the bill again; `from` is a session newer than this render's (voice). */
  const rematch = async (from: BillSession = session) => {
    if (!from.receipt) return;
    setRematching(true); setError(null);
    try {
      const receipt = structuredClone(from.receipt);
      for (const item of receipt.items) if (item.matchConfidence != null && !item.isConfirmed) { item.shares = {}; item.matchConfidence = null; item.needsConfirmation = false; }
      const names = new Map(from.participants.map((p) => [p.id, p.name]));
      const orders = from.preOrders.map((o) => ({ id: o.id, person: names.get(o.participantId) ?? "", dish: o.name, quantity: o.quantity }));
      const { matches } = await api<{ matches: OrderMatch[] }>("/api/match", { body: { items: receipt.items.map((i, index) => ({ index, name: i.name, quantity: i.quantity })), orders } });
      const result = applyMatches(receipt, from.preOrders, matches);
      update((s) => ({ ...s, receipt, preOrders: result.preOrders }));
      setPending(result.needsConfirmation); setMatchesOpen(result.needsConfirmation.length > 0);
    } catch (e) { setError((e as ApiError).message); }
    finally { setRematching(false); }
  };

  /** Runs inside the tap: iOS only starts the microphone from a gesture. */
  const startVoice = () => { haptic(); voice.start(); setVoiceOpen(true); };

  /** What was said becomes people at the table and their pre-orders, then the bill or the recap. */
  const applyVoice = async (entries: VoiceEntry[], next: VoiceNext) => {
    const joining: Participant[] = [];
    const idFor = new Map<string, string>();
    for (const [index, entry] of entries.entries()) {
      const t = entry.target;
      if (t.kind === "seated") { idFor.set(entry.key, t.id); continue; }
      let participant: Participant;
      if (t.kind === "saved") {
        const person = store.people.find((p) => p.id === t.id);
        const seated = session.participants.find((p) => p.personId === t.id);
        if (seated) { idFor.set(entry.key, seated.id); continue; }
        participant = person ? participantFrom(person) : { id: uid(), personId: null, name: "Someone", colorIndex: index % 8 };
      } else {
        try { participant = participantFrom(await store.addPerson(t.name)); }
        catch { participant = { id: uid(), personId: null, name: t.name, colorIndex: (session.participants.length + joining.length) % 8 }; }
      }
      joining.push(participant);
      idFor.set(entry.key, participant.id);
    }
    // Who joins and what they ordered, added onto whatever is already there.
    const withVoice = (s: BillSession): BillSession => {
      const participants = [...s.participants, ...joining.filter((p) => !p.personId || !s.participants.some((x) => x.personId === p.personId))];
      const preOrders = [...s.preOrders];
      for (const entry of entries) {
        const participantId = idFor.get(entry.key);
        if (!participantId) continue;
        for (const dish of entry.dishes) {
          const at = preOrders.findIndex((o) => o.participantId === participantId && normalName(o.name) === normalName(dish.dish));
          if (at >= 0) preOrders[at] = { ...preOrders[at]!, quantity: Math.min(99, preOrders[at]!.quantity + dish.quantity) };
          else preOrders.push({ id: uid(), participantId, name: dish.dish, quantity: dish.quantity });
        }
      }
      return { ...s, participants, preOrders, updatedAt: Date.now() };
    };
    // After the bill is in, what was said goes straight onto its lines.
    if (next === "match") {
      update(withVoice);
      setVoiceOpen(false);
      await rematch(withVoice(session));
      return;
    }
    store.updateFlow((f) => ({ ...f, step: "order", session: withVoice(f.session) }));
    setRecapKey((k) => k + 1);
    setVoiceOpen(false);
    window.scrollTo({ top: 0 });
    if (next === "scan") setCapture({ mode: "camera" });
  };

  /** Seals the split. From here it is a record, not a document. */
  const finish = async () => {
    setSaving(true); setError(null);
    const sealed = { ...session, isSettled: true };
    try {
      const youId = store.you?.id ?? null;
      const before = progressOf(store.history, youId);
      await store.saveSplit(sealed);
      setNewBadges(newlyEarned(before, progressOf([sealed, ...store.history.filter((s) => s.id !== sealed.id)], youId)));
      haptic();
      store.setFlow({ ...flow, session: sealed, step: "done" });
      window.scrollTo({ top: 0 });
    } catch (e) { setError((e as ApiError).message); }
    finally { setSaving(false); }
  };

  const hasWork = session.preOrders.length > 0 || (session.receipt?.items.length ?? 0) > 0;
  const title = step === "people" ? "Who's eating?" : step === "order" ? "What's everyone having?" : step === "review" ? displayVenue(session) : "Summary";

  return (
    <>
      <Screen title={title} large={step !== "review"} flow={step !== "done"}
        left={step === "done" ? null
          : step === "review" && !startsAtReview ? <NavButton onClick={() => setStep("order")}><Icon name="chevronLeft" weight="bold" />Orders</NavButton>
          : step === "order" ? <NavButton onClick={() => setStep("people")}><Icon name="chevronLeft" weight="bold" />People</NavButton>
          : <NavButton onClick={() => (hasWork ? setAbandonOpen(true) : exit())}>Cancel</NavButton>}
        right={step === "done" ? <NavButton bold onClick={exit}>Done</NavButton>
          : step === "review" ? <Menu label="More" items={[
              { label: "Rescan Bill", icon: "camera", onClick: () => setCapture({ mode: "camera" }) },
              { label: "Type the Bill", icon: "text", onClick: () => setTyping(true) },
              ...(session.preOrders.length ? [{ label: "Re-run Matching", icon: "refresh" as const, onClick: () => void rematch() }] : []),
            ]} /> : null}>
        {error && <div className="mb-4"><Notice tone="error">{error}</Notice></div>}
        {rematching && <div className="row-flex c2 t-sub mb-4"><span className="spinner" />Matching orders to the bill…</div>}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={step} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}>
            {step === "people" && <PeopleStep session={session} update={update} />}
            {step === "order" && <OrderStep key={recapKey} initialRecap={recapKey > 0} onVoice={startVoice} session={session} update={update} onScan={() => setCapture({ mode: "camera" })} onPhoto={photos.open} onType={() => setTyping(true)} />}
            {step === "review" && <SplitStep session={session} update={update} pendingCount={pending.length} onReviewMatches={() => setMatchesOpen(true)} />}
            {step === "done" && <SummaryView session={session} celebrate newBadges={newBadges} />}
          </motion.div>
        </AnimatePresence>
      </Screen>

      {step === "people" && (
        <div className="totals-bar">
          <div className="inner">
            <div className="row-flex">
              <MicButton onClick={startVoice} hint={session.participants.length <= 1 ? "Say the orders" : null} />
              <motion.button type="button" className="btn primary lg grow" whileTap={{ scale: 0.97 }} disabled={session.participants.length === 0} onClick={() => setStep("order")}>
                {session.participants.length === 0 ? "Pick who's eating" : <>Next: the orders<Icon name="chevronRight" weight="bold" /></>}
              </motion.button>
            </div>
          </div>
        </div>
      )}
      {step === "review" && <TotalsBar session={session} saving={saving} onDone={() => void finish()} onVoice={startVoice} />}

      {photos.input}
      {capture && <BillCapture source={capture} orders={orders} session={session} onClose={() => setCapture(null)} onScanned={apply}
        onSavedForLater={() => { setCapture(null); store.setFlow(null); navigate("/"); }} />}
      <ManualEntrySheet open={typing} initialText={session.receipt?.rawText ?? ""} onCancel={() => setTyping(false)}
        onDone={(text) => { setTyping(false); setCapture({ mode: "text", text }); }} />
      <VoiceOrdersSheet open={voiceOpen} recorder={voice.recorder} dictation={voice.dictation} session={session} hasBill={step === "review"} onClose={() => setVoiceOpen(false)} onApply={applyVoice} />
      <MatchSheet open={matchesOpen} onClose={() => setMatchesOpen(false)} session={session} update={update} suggestions={pending} setSuggestions={setPending} />
      <Alert open={abandonOpen} title="Discard this split?" message="It hasn't been saved to History yet."
        actions={[{ label: "Keep Going", role: "cancel", onClick: () => setAbandonOpen(false) }, { label: "Discard", role: "destructive", onClick: exit }]} />
    </>
  );
}
