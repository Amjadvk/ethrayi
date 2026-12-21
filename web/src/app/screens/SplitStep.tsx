// The split, on one screen: the bill, who's at the table, and every dish with the people who had it
// as tap-to-toggle avatars. Totals update live in the bar at the bottom.

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { splitSession } from "../../shared/billCalculator";
import { editablePaise, formatPaise, parsePaise } from "../../shared/money";
import { activeShares, bucketOf, CHARGE_LABELS, computedGrandTotal, displayTitle, displayVenue, hasInclusiveTax, hasTax, isAssigned, newItem,
  occurredLabel, uid, type BillSession, type ReceiptCharge, type ReceiptItem } from "../../shared/model";
import { haptic, RollingMoney } from "../components/feedback";
import { MicButton } from "../components/MicButton";
import { Avatar, Icon, Notice, Tile, Toggle } from "../components/ui";
import { useStore } from "../store";
import { PeopleBar } from "./PeopleBar";
import { ChargeSheet, DishSheet } from "./SplitSheets";

type Update = (change: (s: BillSession) => BillSession) => void;

export function SplitStep({ session, update, pendingCount, onReviewMatches }: { session: BillSession; update: Update; pendingCount: number; onReviewMatches: () => void }) {
  const store = useStore();
  const reduce = useReducedMotion();
  const [dish, setDish] = useState<ReceiptItem | null>(null);
  const [charge, setCharge] = useState<{ charge: ReceiptCharge; isNew: boolean } | null>(null);
  const receipt = session.receipt;
  if (!receipt) return null;

  const patchItems = (change: (items: ReceiptItem[]) => ReceiptItem[]) =>
    update((s) => (s.receipt ? { ...s, receipt: { ...s.receipt, items: change(s.receipt.items) } } : s));
  const toggle = (itemId: string, participantId: string) => { haptic(); patchItems((items) => items.map((i) => {
    if (i.id !== itemId) return i;
    const shares = { ...i.shares };
    if ((shares[participantId] ?? 0) > 0) delete shares[participantId]; else shares[participantId] = 1;
    return { ...i, shares, isConfirmed: true, needsConfirmation: false };
  })); };
  const everyoneOn = (itemId: string) => patchItems((items) => items.map((i) =>
    i.id === itemId ? { ...i, shares: Object.fromEntries(session.participants.map((p) => [p.id, 1])), isConfirmed: true, needsConfirmation: false } : i));
  const splitRestEqually = () => patchItems((items) => items.map((i) =>
    isAssigned(i) ? i : { ...i, shares: Object.fromEntries(session.participants.map((p) => [p.id, 1])), isConfirmed: true }));

  const unclaimed = receipt.items.filter((i) => !isAssigned(i));
  const many = session.participants.length > 1;
  const firstName = (name: string) => name.split(" ")[0];
  const isYou = (personId: string | null) => personId !== null && personId === store.you?.id;

  return (
    <div className="stack-lg">
      {/* The bill, as a till slip. */}
      <div className="receipt-wrap">
        <div className="receipt">
          <div className="head">
            <div className="venue">{displayVenue(session)}</div>
            <div className="when">{displayTitle(session)} · {occurredLabel(session)}</div>
            <div className="total">{formatPaise(receipt.printedGrandTotal ?? computedGrandTotal(receipt))}</div>
            <div className="when">{receipt.items.length} dishes{receipt.charges.length ? ` · ${receipt.charges.length} charges` : ""}</div>
          </div>
        </div>
      </div>

      {pendingCount > 0 && (
        <button type="button" className="plain-button" onClick={onReviewMatches}>
          <Notice>{pendingCount} {pendingCount === 1 ? "match is" : "matches are"} worth a quick look. Tap to check.</Notice>
        </button>
      )}
      {receipt.readByBackup && (
        <Notice>Your reader didn't answer, so the backup read this bill. Give the prices a quick look.</Notice>
      )}
      {receipt.suspectPrintedTotal !== null && (
        <Notice>The printed total read as {formatPaise(receipt.suspectPrintedTotal)}, which doesn't match the dishes. Check the prices below against the bill.</Notice>
      )}

      <PeopleBar session={session} update={update} autoFocus={session.participants.length <= 1} />

      <section aria-label="Dishes">
        <div className="section-head">
          <h2>Who had what</h2>
          {many && unclaimed.length > 0 && <button type="button" className="btn sm tinted" onClick={splitRestEqually}>Split the rest equally</button>}
        </div>
        {session.participants.length === 0 && <p className="t-sub c2 mb-3">Add who's at the table above, then tap their names under each dish.</p>}
        <div className="group">
          {receipt.items.map((item, index) => {
            const shares = activeShares(item);
            return (
              <motion.div key={item.id} className={`dish${isAssigned(item) ? "" : " unclaimed"}`}
                initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(index, 12) * 0.03, duration: 0.3 }}>
                <button type="button" className="plain-button row-flex" onClick={() => setDish(item)} aria-label={`Edit ${item.name}`}>
                  <span className="grow">
                    <span className="name">{item.name}</span>
                    {item.needsConfirmation && <span className="flag"><Icon name="question" weight="fill" size={16} /></span>}
                    <span className="meta">
                      {[item.quantity > 1 ? `${item.quantity} × ${formatPaise(item.unitPrice)}` : null, shares.length > 1 ? `Shared ${shares.length} ways` : null].filter(Boolean).join(" · ")}
                      {!isAssigned(item) && <span className="orange">{item.quantity > 1 ? " · " : ""}Nobody yet</span>}
                    </span>
                  </span>
                  <span className="price num">{formatPaise(item.lineTotal)}</span>
                </button>
                {session.participants.length > 0 && (
                  <div className="claimers">
                    {session.participants.map((p) => {
                      const weight = item.shares[p.id] ?? 0;
                      return (
                        <button key={p.id} type="button" className={`claim${weight > 0 ? " on" : ""}`} aria-pressed={weight > 0}
                          aria-label={`${p.name} ${weight > 0 ? "had" : "didn't have"} ${item.name}`} onClick={() => toggle(item.id, p.id)}>
                          <Avatar name={p.name} colorIndex={p.colorIndex} size={26} />
                          {isYou(p.personId) ? "You" : firstName(p.name)}
                          {weight > 1 && <span className="weight">×{weight}</span>}
                        </button>
                      );
                    })}
                    {many && shares.length < session.participants.length && (
                      <button type="button" className="claim text" onClick={() => everyoneOn(item.id)}>All</button>
                    )}
                  </div>
                )}
              </motion.div>
            );
          })}
          <button type="button" className="row action" onClick={() => setDish(newItem())}>
            <Icon name="plusCircle" size={22} />Add a dish
          </button>
        </div>
      </section>

      <ChargesCard session={session} update={update} onEdit={(c) => setCharge({ charge: c, isNew: false })}
        onAdd={() => setCharge({ charge: { id: uid(), kind: "other", label: CHARGE_LABELS.other, amount: 0, isIncludedInPrices: false }, isNew: true })} />

      <DishSheet session={session} item={dish} onClose={() => setDish(null)}
        onSave={(saved) => patchItems((items) => (items.some((i) => i.id === saved.id) ? items.map((i) => (i.id === saved.id ? saved : i)) : [...items, saved]))}
        onDelete={(id) => patchItems((items) => items.filter((i) => i.id !== id))} />
      <ChargeSheet charge={charge?.charge ?? null} isNew={!!charge?.isNew} onClose={() => setCharge(null)}
        onSave={(saved) => update((s) => s.receipt ? { ...s, receipt: { ...s.receipt, charges: s.receipt.charges.some((c) => c.id === saved.id) ? s.receipt.charges.map((c) => (c.id === saved.id ? saved : c)) : [...s.receipt.charges, saved] } } : s)}
        onDelete={(id) => update((s) => s.receipt ? { ...s, receipt: { ...s.receipt, charges: s.receipt.charges.filter((c) => c.id !== id) } } : s)} />
    </div>
  );
}

/** Taxes and charges, shown once: they're shared in proportion to food, never per dish. */
function ChargesCard({ session, update, onEdit, onAdd }: { session: BillSession; update: Update; onEdit: (c: ReceiptCharge) => void; onAdd: () => void }) {
  const receipt = session.receipt!;
  const [printed, setPrinted] = useState(receipt.printedGrandTotal !== null ? editablePaise(receipt.printedGrandTotal) : "");
  const setInclusive = (included: boolean) => update((s) => s.receipt ? {
    ...s, receipt: { ...s.receipt, charges: s.receipt.charges.map((c) => (bucketOf(c.kind) === "tax" ? { ...c, isIncludedInPrices: included } : c)) },
  } : s);
  const computed = computedGrandTotal(receipt);
  const off = receipt.printedGrandTotal !== null ? receipt.printedGrandTotal - computed : 0;

  return (
    <section aria-label="Taxes and charges">
      <div className="section-head"><h2>Taxes &amp; charges</h2></div>
      <div className="group">
        {receipt.charges.map((c) => (
          <button key={c.id} type="button" className="row" onClick={() => onEdit(c)}>
            <span className="grow">{c.label}{c.isIncludedInPrices && <span className="t-foot c2 block">Already in the prices, not added again</span>}</span>
            <span className={`num${c.amount < 0 ? " green" : ""}${c.isIncludedInPrices ? " c2" : ""}`}>{formatPaise(c.amount, { showsSign: c.amount > 0 && !c.isIncludedInPrices })}</span>
          </button>
        ))}
        {hasTax(receipt) && (
          <div className="row">
            <span className="grow">Prices include tax<span className="t-foot c2 block">Worked out from the bill's total</span></span>
            <Toggle label="Prices include tax" checked={hasInclusiveTax(receipt)} onChange={setInclusive} />
          </div>
        )}
        <button type="button" className="row action" onClick={onAdd}><Icon name="plusCircle" size={22} />Add charge or discount</button>
      </div>
      <div className="group">
        <div className="row"><span className="grow t-headline">Bill total</span><span className="num t-headline">{formatPaise(computed)}</span></div>
        <div className="row">
          <span className="grow c2">Printed on the bill</span>
          <input className="right narrow" inputMode="decimal" placeholder="—" aria-label="Total printed on the bill" value={printed}
            onChange={(e) => {
              setPrinted(e.target.value);
              const value = e.target.value.trim() ? parsePaise(e.target.value) : null;
              update((s) => s.receipt ? { ...s, receipt: { ...s.receipt, printedGrandTotal: value, suspectPrintedTotal: value !== null ? null : s.receipt.suspectPrintedTotal } } : s);
            }} />
        </div>
      </div>
      {off !== 0 && <p className="group-note">{formatPaise(Math.abs(off))} off the printed total (restaurants round). It's shared out so everyone's totals match the bill exactly.</p>}
    </section>
  );
}

/** Live totals at the bottom of the split screen, with the button that finishes it. */
export function TotalsBar({ session, saving, onDone, onVoice }: { session: BillSession; saving: boolean; onDone: () => void; onVoice: () => void }) {
  const store = useStore();
  const [open, setOpen] = useState(false);
  const split = splitSession(session);
  const unclaimed = split.unassignedItems.length;
  const label = (id: string, name: string) => {
    const p = session.participants.find((x) => x.id === id);
    return p && p.personId === store.you?.id ? "You" : name.split(" ")[0];
  };
  return (
    <motion.div className="totals-bar" layout transition={{ type: "spring", stiffness: 420, damping: 40 }}>
      <div className="inner">
        {split.participants.length > 0 && (
          <button type="button" className="drawer-handle" onClick={() => setOpen(!open)} aria-expanded={open}>
            <span className="grabber" />
            <span className="t-foot c2">{open ? "Hide breakdown" : "See breakdown"}</span>
          </button>
        )}

        {/* Expanded: what each person owes and why, food and their share of the charges. */}
        <AnimatePresence initial={false}>
          {open && (
            <motion.div key="breakdown" className="breakdown" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.22 }}>
              {split.participants.map((b) => (
                <div key={b.participantId} className="bd-row">
                  <Avatar name={b.name} colorIndex={b.colorIndex} size={30} />
                  <span className="grow">
                    <span className="title">{label(b.participantId, b.name)}</span>
                    <span className="t-foot c2 num">food {formatPaise(b.subtotal)} · charges {formatPaise(b.chargesTotal, { showsSign: b.chargesTotal > 0 })}</span>
                  </span>
                  <b><RollingMoney paise={b.total} /></b>
                </div>
              ))}
              {split.unassigned && (
                <div className="bd-row orange">
                  <Tile icon="tray" tone="amber" size="sm" />
                  <span className="grow fw-bold">Unclaimed</span>
                  <b><RollingMoney paise={split.unassigned.total} /></b>
                </div>
              )}
              <div className="bd-row total">
                <span className="grow t-headline">Bill total</span>
                <b>{formatPaise(split.grandTotal)}</b>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {!open && split.participants.length > 0 && (
          <div className="owe" aria-label="Running totals">
            <AnimatePresence initial={false}>
              {split.participants.map((b) => (
                <motion.span key={b.participantId} layout className="who" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }}>
                  <Avatar name={b.name} colorIndex={b.colorIndex} size={24} />
                  {label(b.participantId, b.name)} <b><RollingMoney paise={b.total} /></b>
                </motion.span>
              ))}
              {split.unassigned && (
                <motion.span key="left" layout className="who left" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  Unclaimed <b><RollingMoney paise={split.unassigned.total} /></b>
                </motion.span>
              )}
            </AnimatePresence>
          </div>
        )}
        <motion.div layout="position" className="row-flex">
          <MicButton onClick={onVoice} />
          <motion.button type="button" className="btn primary lg grow" whileTap={{ scale: 0.97 }} disabled={saving || !session.receipt?.items.length} onClick={onDone}>
            {saving ? <><span className="spinner" />Saving…</> : unclaimed ? `Finish with ${unclaimed} unclaimed` : "Finish split"}
          </motion.button>
        </motion.div>
      </div>
    </motion.div>
  );
}
