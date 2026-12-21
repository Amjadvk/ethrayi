// The sheets behind the split screen: one Dish sheet (name, quantity, price and who had how much,
// all in one place), the charge editor, and the quick look at uncertain matches.

import { useEffect, useState } from "react";
import { editablePaise, formatPaise, parsePaise } from "../../shared/money";
import { CHARGE_KINDS, CHARGE_LABELS, splitItem, type BillSession, type ChargeKind, type ReceiptCharge, type ReceiptItem } from "../../shared/model";
import type { MatchSuggestion } from "../../shared/scan";
import { Avatar, Icon, NavButton, noAutocorrect, Sheet, Stepper, Toggle } from "../components/ui";
import { useStore } from "../store";

type Update = (change: (s: BillSession) => BillSession) => void;

export function DishSheet({ session, item, onClose, onSave, onDelete }: {
  session: BillSession; item: ReceiptItem | null; onClose: () => void; onSave: (item: ReceiptItem) => void; onDelete: (id: string) => void;
}) {
  const store = useStore();
  const [draft, setDraft] = useState<ReceiptItem | null>(item);
  const [unit, setUnit] = useState("");
  const [total, setTotal] = useState("");
  const [totalTyped, setTotalTyped] = useState(false);
  useEffect(() => {
    setDraft(item);
    setUnit(item?.unitPrice ? editablePaise(item.unitPrice) : "");
    setTotal(item?.lineTotal ? editablePaise(item.lineTotal) : "");
    setTotalTyped(false);
  }, [item]);
  const isNew = !!item && !session.receipt?.items.some((i) => i.id === item.id);

  const lineTotal = draft ? (parsePaise(total) ?? (parsePaise(unit) ?? 0) * draft.quantity) : 0;
  const preview = draft ? splitItem({ ...draft, lineTotal }) : new Map<string, number>();
  const follow = (quantity: number, unitText: string) => { if (!totalTyped) setTotal(editablePaise((parsePaise(unitText) ?? 0) * quantity)); };
  const setWeight = (id: string, weight: number) => setDraft((d) => {
    if (!d) return d;
    const shares = { ...d.shares };
    if (weight <= 0) delete shares[id]; else shares[id] = weight;
    return { ...d, shares };
  });
  const save = () => {
    if (!draft) return;
    const unitPrice = parsePaise(unit) ?? 0;
    onSave({ ...draft, name: draft.name.trim() || "Item", unitPrice, lineTotal: parsePaise(total) ?? unitPrice * draft.quantity, isConfirmed: true, needsConfirmation: false });
    onClose();
  };

  return (
    <Sheet open={!!item} title={isNew ? "New Dish" : "Dish"} onDismiss={onClose}
      left={<NavButton onClick={onClose}>Cancel</NavButton>} right={<NavButton bold onClick={save}>Done</NavButton>}>
      {draft && (
        <>
          <div className="group mt-2">
            <div className="row"><input placeholder="Dish name" value={draft.name} autoFocus={isNew} aria-label="Dish name" autoCapitalize="words" {...noAutocorrect} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
            <div className="row"><span className="grow">Quantity <b className="num">{draft.quantity}</b></span>
              <Stepper value={draft.quantity} min={1} max={99} onChange={(q) => { setDraft({ ...draft, quantity: q }); follow(q, unit); }} /></div>
            <div className="row"><span>Price each</span><input className="right" inputMode="decimal" placeholder="0" value={unit} aria-label="Price each" onChange={(e) => { setUnit(e.target.value); follow(draft.quantity, e.target.value); }} /></div>
            <div className="row"><span>Line total</span><input className="right" inputMode="decimal" placeholder="0" value={total} aria-label="Line total" onChange={(e) => { setTotal(e.target.value); setTotalTyped(true); }} /></div>
          </div>

          <div className="group-label">Who had it</div>
          <div className="group">
            {session.participants.length === 0 && <div className="row c2 t-sub">Add people on the split screen first.</div>}
            {session.participants.map((p) => {
              const weight = draft.shares[p.id] ?? 0;
              return (
                <div key={p.id} className="row with-avatar">
                  <Avatar name={p.name} colorIndex={p.colorIndex} you={p.personId !== null && p.personId === store.you?.id} />
                  <span className="grow">
                    <span className="block">{p.name}</span>
                    <span className="t-foot c2 num">{weight > 0 ? `${weight === 1 ? "1 share" : `${weight} shares`} · ${formatPaise(preview.get(p.id) ?? 0)}` : "Didn't have it"}</span>
                  </span>
                  <Stepper value={weight} min={0} max={20} label={`${p.name}'s share`} onChange={(w) => setWeight(p.id, w)} />
                </div>
              );
            })}
          </div>
          <p className="group-note">Give someone 2 shares if they had twice as much. The price splits by shares, to the paisa.</p>
          {session.participants.length > 1 && (
            <div className="row-flex mt-3">
              <button type="button" className="btn tinted grow" onClick={() => setDraft({ ...draft, shares: Object.fromEntries(session.participants.map((p) => [p.id, 1])) })}>Everyone equally</button>
              <button type="button" className="btn surface grow" onClick={() => setDraft({ ...draft, shares: {} })}>Nobody yet</button>
            </div>
          )}
          {!isNew && (
            <div className="group spaced">
              <button type="button" className="row destructive" onClick={() => { onDelete(draft.id); onClose(); }}>Delete Dish</button>
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

export function ChargeSheet({ charge, isNew, onClose, onSave, onDelete }: {
  charge: ReceiptCharge | null; isNew: boolean; onClose: () => void; onSave: (c: ReceiptCharge) => void; onDelete: (id: string) => void;
}) {
  const [draft, setDraft] = useState<ReceiptCharge | null>(charge);
  const [amount, setAmount] = useState("");
  const [reduces, setReduces] = useState(false);
  useEffect(() => {
    setDraft(charge);
    setAmount(charge?.amount ? editablePaise(Math.abs(charge.amount)) : "");
    setReduces(!!charge && (charge.amount < 0 || charge.kind === "discount"));
  }, [charge]);
  const save = () => {
    if (!draft) return;
    const magnitude = Math.abs(parsePaise(amount) ?? 0);
    onSave({ ...draft, label: draft.label.trim() || CHARGE_LABELS[draft.kind], amount: reduces ? -magnitude : magnitude });
    onClose();
  };
  return (
    <Sheet open={!!charge} title={isNew ? "New Charge" : "Charge"} onDismiss={onClose}
      left={<NavButton onClick={onClose}>Cancel</NavButton>} right={<NavButton bold onClick={save}>Done</NavButton>}>
      {draft && (
        <>
          <div className="group mt-2">
            <div className="row"><span className="grow">Type</span>
              <select value={draft.kind} aria-label="Type" className="compact"
                onChange={(e) => { const kind = e.target.value as ChargeKind; setDraft({ ...draft, kind, label: CHARGE_LABELS[kind] }); if (kind === "discount") setReduces(true); }}>
                {CHARGE_KINDS.map((k) => <option key={k} value={k}>{CHARGE_LABELS[k]}</option>)}
              </select>
            </div>
            <div className="row"><input placeholder="Label" aria-label="Label" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></div>
            <div className="row"><span>Amount</span><input className="right" inputMode="decimal" placeholder="0" aria-label="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
            <div className="row"><span className="grow">Reduces the bill</span><Toggle label="Reduces the bill" checked={reduces} onChange={setReduces} /></div>
          </div>
          <p className="group-note">Taxes, service charges and discounts are shared in proportion to what each person ate.</p>
          {!isNew && <div className="group spaced"><button type="button" className="row destructive" onClick={() => { onDelete(draft.id); onClose(); }}>Delete Charge</button></div>}
        </>
      )}
    </Sheet>
  );
}

/** Plausible-but-uncertain automatic matches, for a quick yes or no. */
export function MatchSheet({ open, onClose, session, update, suggestions, setSuggestions }: {
  open: boolean; onClose: () => void; session: BillSession; update: Update; suggestions: MatchSuggestion[]; setSuggestions: (s: MatchSuggestion[]) => void;
}) {
  const resolve = (chosen: MatchSuggestion[], keep: boolean) => {
    update((s) => {
      if (!s.receipt) return s;
      const items = s.receipt.items.map((item) => {
        const mine = chosen.filter((x) => x.receiptItemId === item.id);
        if (!mine.length) return item;
        if (keep) return { ...item, needsConfirmation: false, isConfirmed: true };
        const shares = { ...item.shares };
        for (const x of mine) delete shares[x.participantId];
        return { ...item, shares, needsConfirmation: false, matchConfidence: null };
      });
      const preOrders = keep ? s.preOrders : s.preOrders.map((o) => (chosen.some((x) => x.preOrderId === o.id) ? { ...o, matchedReceiptItemId: null } : o));
      return { ...s, receipt: { ...s.receipt, items }, preOrders };
    });
    const rest = suggestions.filter((x) => !chosen.includes(x));
    setSuggestions(rest);
    if (!rest.length) onClose();
  };
  return (
    <Sheet open={open && suggestions.length > 0} title="Check Matches" onDismiss={onClose}
      right={<NavButton bold onClick={() => resolve(suggestions, true)}>Keep All</NavButton>}>
      <p className="c2 t-sub mt-1 mb-4">These look like what someone ordered, but the names on the bill aren't an exact match.</p>
      <div className="group">
        {suggestions.map((s) => {
          const p = session.participants.find((x) => x.id === s.participantId);
          return (
            <div key={s.id} className="row stacked">
              <div className="row-flex tight">
                {p && <Avatar name={p.name} colorIndex={p.colorIndex} size={28} />}
                <span className="grow t-sub"><span className="c2">{p?.name} ordered </span>{s.preOrderName}</span>
              </div>
              <div className="row-flex tight">
                <Icon name="chevronRight" className="c3" size={14} />
                <span className="grow">{s.receiptItemName}</span>
                <span className="t-foot orange num">{Math.round(s.score * 100)}% sure</span>
              </div>
              <div className="row-flex">
                <button type="button" className="btn sm primary" onClick={() => resolve([s], true)}>Yes, that's it</button>
                <button type="button" className="btn sm" onClick={() => resolve([s], false)}>No</button>
              </div>
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}
