// "Who's splitting?" — everyone at the table as a circle, with a + that opens a name field in place.
// Saved people and groups sit underneath as one-tap suggestions that filter as you type.

import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";
import { participantFrom, type BillSession, type Participant } from "../../shared/model";
import { Alert, Avatar, Icon, NavButton, noAutocorrect, Sheet } from "../components/ui";
import { PeopleStep } from "./PeopleStep";
import { useStore } from "../store";

type Update = (change: (s: BillSession) => BillSession) => void;

export function PeopleBar({ session, update, autoFocus }: { session: BillSession; update: Update; autoFocus?: boolean }) {
  const store = useStore();
  const [draft, setDraft] = useState("");
  // The name field opens by itself while nobody but you is at the table.
  const [adding, setAdding] = useState(!!autoFocus);
  const [editing, setEditing] = useState<Participant | null>(null);
  const [pitOpen, setPitOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const atTable = new Set(session.participants.map((p) => p.personId).filter(Boolean));

  const join = (people: Participant[]) =>
    update((s) => ({ ...s, participants: [...s.participants, ...people.filter((p) => !s.participants.some((x) => x.personId && x.personId === p.personId))] }));

  const addTyped = async () => {
    const name = draft.trim();
    if (!name) { setAdding(false); return; }
    setDraft("");
    try {
      const person = await store.addPerson(name); // saved for next time, or the existing person with that name
      join([participantFrom(person)]);
    } catch {
      // No signal: they still join this bill by name, just not saved to People yet.
      join([{ id: crypto.randomUUID(), personId: null, name, colorIndex: session.participants.length % 8 }]);
    }
    input.current?.focus(); // stay put: there's usually more than one
  };

  const q = draft.trim().toLowerCase();
  const people = store.people.filter((p) => !atTable.has(p.id) && (!q || p.name.toLowerCase().includes(q))).slice(0, 12);
  const groups = q ? [] : store.rankedGroups(4).filter((g) => g.memberIds.some((id) => !atTable.has(id)));
  const isYou = (p: Participant) => p.personId !== null && p.personId === store.you?.id;

  return (
    <section className="card people-card" aria-label="Who's splitting">
      <div className="row-flex mb-3">
        <span className="t-headline grow">Who's splitting?</span>
        {session.participants.length > 0 && <span className="t-foot c2 num">{session.participants.length}</span>}
      </div>

      <div className="people-row">
        <AnimatePresence initial={false}>
          {session.participants.map((p) => (
            <motion.button key={p.id} layout type="button" className="person" onClick={() => setEditing(p)} aria-label={`${p.name}, edit`}
              initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}
              transition={{ type: "spring", stiffness: 520, damping: 30 }}>
              <Avatar name={p.name} colorIndex={p.colorIndex} size={48} you={isYou(p)} />
              <span className="truncate">{isYou(p) ? "You" : p.name.split(" ")[0]}</span>
            </motion.button>
          ))}
        </AnimatePresence>
        <motion.button layout type="button" className="person" aria-label="Add people" onClick={() => setPitOpen(true)}>
          <span className="add-circle"><Icon name="plus" weight="bold" /></span>
          <span>Add</span>
        </motion.button>
      </div>

      <AnimatePresence initial={false}>
        {adding && (
          <motion.div key="add" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }} className="clip">
            <form className="dish-input mt-4" onSubmit={(e) => { e.preventDefault(); void addTyped(); }}>
              <Icon name="personPlus" />
              <input ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add new person"
                aria-label="Add new person" autoFocus={autoFocus} autoCapitalize="words" autoComplete="off" {...noAutocorrect} enterKeyHint="done" />
              {draft.trim() ? <button type="submit">Add</button> : <button type="button" onClick={() => setAdding(false)}>Done</button>}
            </form>
            {(groups.length > 0 || people.length > 0) && (
              <div className="chips scroll mt-3">
                {groups.map((g) => (
                  <button key={g.id} type="button" className="chip text" onClick={() => join(store.members(g).map(participantFrom))}>
                    <Icon name="group" size={16} />{g.name}
                  </button>
                ))}
                {people.map((p) => (
                  <button key={p.id} type="button" className="chip" onMouseDown={(e) => e.preventDefault()} onClick={() => { join([participantFrom(p)]); setDraft(""); }}>
                    <Avatar name={p.name} colorIndex={p.colorIndex} size={26} />{p.name}
                  </button>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <ParticipantSheet session={session} update={update} participant={editing} onClose={() => setEditing(null)} />
      {/* The same pile of friends as when taking orders. */}
      <Sheet open={pitOpen} title="Who's eating?" onDismiss={() => setPitOpen(false)} right={<NavButton bold onClick={() => setPitOpen(false)}>Done</NavButton>}>
        <div className="pit-sheet"><PeopleStep session={session} update={update} /></div>
      </Sheet>
    </section>
  );
}

/** Rename someone, swap them for a saved person, or take them off this bill. */
function ParticipantSheet({ session, update, participant, onClose }: { session: BillSession; update: Update; participant: Participant | null; onClose: () => void }) {
  const store = useStore();
  const [name, setName] = useState("");
  const [for_, setFor] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  if (participant && for_ !== participant.id) { setFor(participant.id); setName(participant.name); }

  const patch = (changes: Partial<Participant>) =>
    update((s) => ({ ...s, participants: s.participants.map((p) => (p.id === participant?.id ? { ...p, ...changes } : p)) }));
  const save = async () => {
    const trimmed = name.trim();
    if (!participant || !trimmed) return;
    if (trimmed !== participant.name) {
      if (participant.personId) { await store.renamePerson(participant.personId, trimmed); patch({ name: trimmed }); }
      else { const person = await store.addPerson(trimmed); patch({ personId: person.id, name: person.name, colorIndex: person.colorIndex }); }
    }
    onClose();
  };
  const remove = () => {
    if (!participant) return;
    update((s) => ({
      ...s,
      participants: s.participants.filter((p) => p.id !== participant.id),
      preOrders: s.preOrders.filter((o) => o.participantId !== participant.id),
      receipt: s.receipt && { ...s.receipt, items: s.receipt.items.map((i) => { const shares = { ...i.shares }; delete shares[participant.id]; return { ...i, shares }; }) },
    }));
    setConfirmRemove(false);
    onClose();
  };
  const others = store.people.filter((p) => p.id !== participant?.personId && !session.participants.some((x) => x.personId === p.id));

  return (
    <Sheet open={!!participant} title={participant?.name ?? ""} onDismiss={onClose}
      left={<NavButton onClick={onClose}>Cancel</NavButton>} right={<NavButton bold disabled={!name.trim()} onClick={() => void save()}>Done</NavButton>}>
      <div className="group-label">Name</div>
      <div className="group">
        <form className="row" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="words" {...noAutocorrect} enterKeyHint="done" aria-label="Name" />
        </form>
      </div>
      {others.length > 0 && (
        <>
          <div className="group-label">Or swap for someone saved</div>
          <div className="group">
            {others.slice(0, 20).map((p) => (
              <button key={p.id} type="button" className="row with-avatar" onClick={() => { patch({ personId: p.id, name: p.name, colorIndex: p.colorIndex }); onClose(); }}>
                <Avatar name={p.name} colorIndex={p.colorIndex} /><span className="grow">{p.name}</span>
              </button>
            ))}
          </div>
          <p className="group-note">Anything already assigned to them stays assigned.</p>
        </>
      )}
      <div className="group spaced">
        <button type="button" className="row destructive" onClick={() => setConfirmRemove(true)}>Remove from This Bill</button>
      </div>
      <Alert open={confirmRemove} title={`Remove ${participant?.name ?? ""}?`} message="Their dishes go back to unassigned. They stay saved in People."
        actions={[{ label: "Cancel", role: "cancel", onClick: () => setConfirmRemove(false) }, { label: "Remove", role: "destructive", onClick: remove }]} />
    </Sheet>
  );
}
