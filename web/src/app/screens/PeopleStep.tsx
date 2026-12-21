// Step one of taking orders: who's eating? The table sits at the top; everyone else is in the
// pile below. Tap someone and they fly up to a seat (whoosh, then a pop as they land). Tap a seat to
// send them back. One job on this screen, nothing else.

import { AnimatePresence, motion, useAnimate, useReducedMotion } from "motion/react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { participantFrom, type BillSession, type Participant, type Person } from "../../shared/model";
import { haptic } from "../components/feedback";
import { PeoplePit, type PitItem } from "../components/PeoplePit";
import { Avatar, Icon, noAutocorrect } from "../components/ui";
import { pop, whoosh } from "../sound";
import { useStore } from "../store";

type Update = (change: (s: BillSession) => BillSession) => void;

export function PeopleStep({ session, update }: { session: BillSession; update: Update }) {
  const store = useStore();
  const flights = useRef(new Map<string, DOMRect>()); // where each new arrival took off from
  const [draft, setDraft] = useState("");
  const atTable = new Set(session.participants.map((p) => p.personId).filter(Boolean));

  // How often each person has come along: frequent friends get bigger circles.
  const items = useMemo<PitItem[]>(() => {
    const seen = new Map<string, number>();
    for (const h of store.history) for (const p of h.participants) if (p.personId) seen.set(p.personId, (seen.get(p.personId) ?? 0) + 1);
    const most = Math.max(1, ...seen.values());
    const people: PitItem[] = store.people.filter((p) => !atTable.has(p.id))
      .map((p) => ({ id: p.id, kind: "person", label: p.name, colorIndex: p.colorIndex, weight: (seen.get(p.id) ?? 0) / most }));
    const groups: PitItem[] = store.rankedGroups(4).filter((g) => g.memberIds.some((id) => !atTable.has(id) && store.people.some((p) => p.id === id)))
      .map((g) => ({ id: `group:${g.id}`, kind: "group", label: g.name, weight: 0.85 }));
    return [...groups, ...people];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.people, store.groups, store.history, session.participants]);

  const seat = (people: Person[], from?: DOMRect) => {
    const joined = people.map(participantFrom);
    joined.forEach((p) => from && flights.current.set(p.id, from));
    update((s) => ({ ...s, participants: [...s.participants, ...joined.filter((p) => !s.participants.some((x) => x.personId === p.personId))] }));
  };

  const pick = (item: PitItem, from: DOMRect) => {
    haptic();
    whoosh();
    if (item.kind === "person") {
      const person = store.people.find((p) => p.id === item.id);
      if (person) seat([person], from);
      return;
    }
    const group = store.groups.find((g) => `group:${g.id}` === item.id);
    if (group) seat(store.members(group).filter((p) => !atTable.has(p.id)), from);
  };

  const unseat = (p: Participant) => {
    haptic(); pop(0.75);
    update((s) => ({ ...s, participants: s.participants.filter((x) => x.id !== p.id), preOrders: s.preOrders.filter((o) => o.participantId !== p.id) }));
  };

  const addNew = async () => {
    const name = draft.trim();
    if (!name) return;
    setDraft("");
    try { seat([await store.addPerson(name)]); }
    catch { update((s) => ({ ...s, participants: [...s.participants, { id: crypto.randomUUID(), personId: null, name, colorIndex: s.participants.length % 8 }] })); }
    pop(1.1); haptic();
  };

  return (
    <div className="people-step">
      <section className="table" aria-label="At the table">
        <div className="row-flex mb-3">
          <span className="t-headline grow">At the table</span>
          <span className="t-foot c2 num">{session.participants.length || ""}</span>
        </div>
        <div className="seats">
          {session.participants.length === 0 && <span className="t-sub c3 placeholder">Tap people below to bring them here.</span>}
          <AnimatePresence initial={false}>
            {session.participants.map((p) => (
              <Seat key={p.id} participant={p} you={p.personId !== null && p.personId === store.you?.id}
                from={flights.current.get(p.id)} onLanded={() => flights.current.delete(p.id)} onTap={() => unseat(p)} />
            ))}
          </AnimatePresence>
        </div>
        {/* Someone new is always one field away: no extra circle in the pile for it. */}
        <form className="dish-input" onSubmit={(e) => { e.preventDefault(); void addNew(); }}>
          <Icon name="personPlus" />
          <input autoFocus={items.length === 0} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add new person" aria-label="Add new person"
            autoCapitalize="words" autoComplete="off" {...noAutocorrect} enterKeyHint="done" />
          {draft.trim() && <button type="submit">Add</button>}
        </form>
      </section>
      <p className="t-foot c2 pit-hint">{items.length > 0 ? "Tap someone to seat them. Bigger circles are friends you eat with most." : "Type a name above to bring someone to the table."}</p>
      <PeoplePit items={items} onPick={pick} />
    </div>
  );
}

/** A seat at the table. A new arrival flies in from where it was tapped, then lands with a pop. */
function Seat({ participant, you, from, onLanded, onTap }: { participant: Participant; you: boolean; from?: DOMRect; onLanded: () => void; onTap: () => void }) {
  const [scope, animate] = useAnimate();
  const reduce = useReducedMotion();
  useLayoutEffect(() => {
    if (!from || !scope.current || reduce) { if (from) onLanded(); return; }
    const to = (scope.current as HTMLElement).getBoundingClientRect();
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const s = from.width / to.width;
    animate(scope.current, { x: [dx, 0], y: [dy, 0], scale: [s, 1.12, 1] }, { type: "spring", stiffness: 260, damping: 22, mass: 0.9 })
      .then(() => { pop(); onLanded(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Two layers: the button shuffles when someone else leaves (layout); the inner part does the flight.
  return (
    <motion.button type="button" className="seat" layout onClick={onTap} aria-label={`${participant.name}, tap to remove from the table`}
      exit={{ opacity: 0, scale: 0.5, y: 30 }} transition={{ type: "spring", stiffness: 420, damping: 30 }}>
      <span ref={scope} className="seat-inner">
        <Avatar name={participant.name} colorIndex={participant.colorIndex} size={52} you={you} />
        <span className="truncate">{you ? "You" : participant.name.split(" ")[0]}</span>
      </span>
    </motion.button>
  );
}
