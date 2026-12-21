// Step two of taking orders: what's everyone having? One person at a time, one question on screen.
// The ring around each avatar fills once they have a dish, so it's obvious who's still missing.
// Their usual dishes and "same as" the previous person make most orders a tap or two.
// Under the hood each person's portion is a pre-order; a shared dish is one per sharer.

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useMemo, useRef, useState } from "react";
import { uid, type BillSession, type Participant, type PreOrderItem } from "../../shared/model";
import { haptic } from "../components/feedback";
import { Avatar, Icon, noAutocorrect, Stepper } from "../components/ui";
import { chime, tick } from "../sound";
import { MicButton } from "../components/MicButton";
import { useStore } from "../store";

type Update = (change: (s: BillSession) => BillSession) => void;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function OrderStep({ session, update, onScan, onPhoto, onType, onVoice, initialRecap = false }: {
  session: BillSession; update: Update; onScan: () => void; onPhoto: () => void; onType: () => void; onVoice: () => void; initialRecap?: boolean;
}) {
  const store = useStore();
  const reduce = useReducedMotion();
  const people = session.participants;
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const [recap, setRecap] = useState(initialRecap);
  const [draft, setDraft] = useState("");
  const [sharing, setSharing] = useState<string | null>(null); // the dish whose sharers are showing
  const input = useRef<HTMLInputElement>(null);
  const current = people[Math.min(index, people.length - 1)];
  const isYou = (p: Participant) => p.personId !== null && p.personId === store.you?.id;
  const first = (p: Participant) => (isYou(p) ? "You" : p.name.split(" ")[0]!);
  const ordersOf = (p: Participant) => session.preOrders.filter((o) => o.participantId === p.id);

  // Each person's usual dishes, from what they had in past splits.
  const usual = useMemo(() => {
    const byPerson = new Map<string, Map<string, number>>();
    for (const h of store.history) {
      for (const p of h.participants) {
        if (!p.personId) continue;
        const names = [
          ...h.preOrders.filter((o) => o.participantId === p.id).map((o) => o.name),
          ...(h.receipt?.items ?? []).filter((i) => (i.shares[p.id] ?? 0) > 0).map((i) => i.name),
        ];
        const counts = byPerson.get(p.personId) ?? new Map<string, number>();
        for (const n of new Set(names)) counts.set(n, (counts.get(n) ?? 0) + 1);
        byPerson.set(p.personId, counts);
      }
    }
    return byPerson;
  }, [store.history]);

  if (!current) return null;
  const mine = ordersOf(current);
  const previous = index > 0 ? people[index - 1] : undefined;
  const theirUsual = [...(current.personId ? usual.get(current.personId) ?? new Map<string, number>() : new Map<string, number>()).entries()]
    .sort((a, b) => b[1] - a[1]).map(([n]) => n).filter((n) => !mine.some((o) => same(o.name, n))).slice(0, 6);
  const typed = draft.trim() ? store.dishSuggestions(draft, 6).filter((n) => !mine.some((o) => same(o.name, n))) : [];

  const add = (dish: string, forId = current.id) => {
    const name = dish.trim();
    if (!name) return;
    update((s) => {
      const existing = s.preOrders.find((o) => o.participantId === forId && same(o.name, name));
      return { ...s, preOrders: existing ? s.preOrders.map((o) => (o === existing ? { ...o, quantity: o.quantity + 1 } : o)) : [...s.preOrders, { id: uid(), participantId: forId, name, quantity: 1 }] };
    });
    tick(mine.length); haptic();
    setDraft("");
    input.current?.focus();
  };
  const copyPrevious = () => { if (!previous) return; ordersOf(previous).forEach((o, i) => setTimeout(() => add(o.name), i * 90)); };
  const setQuantity = (o: PreOrderItem, quantity: number) => update((s) => ({
    ...s, preOrders: quantity <= 0 ? s.preOrders.filter((x) => x.id !== o.id) : s.preOrders.map((x) => (x.id === o.id ? { ...x, quantity } : x)),
  }));
  const toggleSharer = (o: PreOrderItem, p: Participant) => {
    haptic();
    update((s) => {
      const theirs = s.preOrders.find((x) => x.participantId === p.id && same(x.name, o.name));
      return { ...s, preOrders: theirs ? s.preOrders.filter((x) => x.id !== theirs.id) : [...s.preOrders, { id: uid(), participantId: p.id, name: o.name, quantity: 1 }] };
    });
  };
  const go = (to: number) => {
    if (to >= people.length) { setRecap(true); chime(); haptic(); return; }
    setDirection(to > index ? 1 : -1); setIndex(Math.max(0, to)); setDraft(""); setSharing(null); setRecap(false);
  };

  return (
    <div className="order-step">
      {/* Everyone at the table; the ring fills once they have something. */}
      <div className="plates" role="tablist" aria-label="Who's ordering">
        {people.map((p, i) => {
          const count = ordersOf(p).reduce((t, o) => t + o.quantity, 0);
          return (
            <button key={p.id} type="button" role="tab" aria-selected={!recap && i === index} className={`plate${!recap && i === index ? " on" : ""}${count ? " full" : ""}`}
              onClick={() => go(i)} aria-label={`${p.name}, ${count} ${count === 1 ? "dish" : "dishes"}`}>
              <span className="ring"><Avatar name={p.name} colorIndex={p.colorIndex} size={40} /></span>
              {count > 0 && <motion.span key={count} className="plate-count" initial={reduce ? false : { scale: 0.4 }} animate={{ scale: 1 }}>{count}</motion.span>}
              <span className="truncate">{first(p)}</span>
            </button>
          );
        })}
      </div>

      <AnimatePresence mode="popLayout" initial={false} custom={direction}>
        {!recap ? (
          <motion.section key={current.id} className="card focus-card" custom={direction}
            initial={reduce ? false : { opacity: 0, x: 60 * direction }} animate={{ opacity: 1, x: 0 }} exit={reduce ? undefined : { opacity: 0, x: -60 * direction }}
            transition={{ type: "spring", stiffness: 380, damping: 34 }}>
            <div className="focus-head">
              <Avatar name={current.name} colorIndex={current.colorIndex} size={64} you={isYou(current)} />
              <h2>{isYou(current) ? "What are you having?" : `What's ${first(current)} having?`}</h2>
            </div>
            <form className="dish-input big" onSubmit={(e) => { e.preventDefault(); add(draft); }}>
              <Icon name="plusCircle" />
              <input ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a dish" aria-label={`A dish for ${current.name}`}
                autoFocus autoCapitalize="words" autoComplete="off" {...noAutocorrect} enterKeyHint="done" />
              {draft.trim() && <button type="submit">Add</button>}
            </form>

            {(typed.length > 0 || theirUsual.length > 0 || (previous && mine.length === 0 && ordersOf(previous).length > 0)) && (
              <div className="chips scroll">
                {previous && mine.length === 0 && ordersOf(previous).length > 0 && !draft.trim() && (
                  <button type="button" className="chip text same-as" onMouseDown={(e) => e.preventDefault()} onClick={copyPrevious}>
                    <Icon name="copy" size={16} />Same as {isYou(previous) ? "you" : first(previous)}
                  </button>
                )}
                {(draft.trim() ? typed : theirUsual).map((n) => (
                  <button key={n} type="button" className="chip text" onMouseDown={(e) => e.preventDefault()} onClick={() => add(n)}>{n}</button>
                ))}
              </div>
            )}
            {!draft.trim() && theirUsual.length > 0 && <p className="t-cap c2 mt-1">{isYou(current) ? "Your" : `${first(current)}'s`} usual</p>}

            {/* The plate: what they're having. */}
            <div className="plate-list">
              <AnimatePresence initial={false}>
                {mine.map((o) => {
                  const sharers = people.filter((p) => p.id !== current.id && ordersOf(p).some((x) => same(x.name, o.name)));
                  return (
                    <motion.div key={o.id} layout className="plate-dish" initial={reduce ? false : { opacity: 0, scale: 0.85, y: -8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9 }}
                      transition={{ type: "spring", stiffness: 520, damping: 30 }}>
                      <div className="row-flex">
                        <span className="grow">
                          <span className="fw-bold">{o.name}</span>
                          {sharers.length > 0 && <span className="t-foot c2 block">Shared with {sharers.map(first).join(", ")}</span>}
                        </span>
                        {people.length > 1 && (
                          <button type="button" className={`icon-btn${sharing === o.id ? " on" : ""}`} aria-label={`Share ${o.name}`} aria-expanded={sharing === o.id}
                            onClick={() => setSharing(sharing === o.id ? null : o.id)}><Icon name="people" /></button>
                        )}
                        <span className="num c2 x">×{o.quantity}</span>
                        <Stepper value={o.quantity} min={0} max={30} label={`${o.name} quantity`} onChange={(q) => setQuantity(o, q)} />
                      </div>
                      <AnimatePresence initial={false}>
                        {sharing === o.id && (
                          <motion.div className="claimers" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                            {people.filter((p) => p.id !== current.id).map((p) => {
                              const on = sharers.includes(p);
                              return (
                                <button key={p.id} type="button" className={`claim${on ? " on" : ""}`} aria-pressed={on} onClick={() => toggleSharer(o, p)}>
                                  <Avatar name={p.name} colorIndex={p.colorIndex} size={24} />{first(p)}
                                </button>
                              );
                            })}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
              {mine.length === 0 && <p className="t-sub c3 center mt-3">Nothing yet. Not eating? Just skip.</p>}
            </div>
          </motion.section>
        ) : (
          <motion.section key="recap" className="receipt-wrap" initial={reduce ? false : { opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <div className="receipt">
              <div className="head"><div className="venue">The order</div><div className="when">{session.preOrders.length ? "Scan the bill when it comes" : "Nothing ordered yet"}</div></div>
              <div className="perf" />
              {people.map((p, i) => {
                const list = ordersOf(p);
                return (
                  <button key={p.id} type="button" className="plain-button recap-row" onClick={() => go(i)} aria-label={`Edit ${p.name}'s order`}>
                    <Avatar name={p.name} colorIndex={p.colorIndex} size={30} you={isYou(p)} />
                    <span className="grow">
                      <span className="title block fw-bold">{first(p)}</span>
                      <span className="t-foot sub">{list.length ? list.map((o) => (o.quantity > 1 ? `${o.quantity} × ${o.name}` : o.name)).join(", ") : "Nothing"}</span>
                    </span>
                    <Icon name="pencil" size={16} />
                  </button>
                );
              })}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      <div className="totals-bar">
        <div className="inner">
          {!recap ? (
            <div className="row-flex">
              <MicButton onClick={onVoice} />
              {index > 0 && <button type="button" className="btn tinted square" aria-label="Previous person" onClick={() => go(index - 1)}><Icon name="chevronLeft" weight="bold" /></button>}
              <motion.button type="button" className="btn primary lg grow" whileTap={{ scale: 0.97 }} onClick={() => go(index + 1)}>
                {index + 1 < people.length ? <>Next: {first(people[index + 1]!)}<Icon name="chevronRight" weight="bold" /></> : <>Done ordering<Icon name="check" weight="bold" /></>}
              </motion.button>
            </div>
          ) : (
            <>
              <motion.button type="button" className="btn primary lg block" whileTap={{ scale: 0.97 }} onClick={onScan}><Icon name="camera" weight="fill" />Scan the bill</motion.button>
              <div className="row-flex">
                <button type="button" className="btn tinted grow" onClick={onPhoto}><Icon name="photos" />Photo</button>
                <button type="button" className="btn tinted grow" onClick={onType}><Icon name="text" />Type it</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
