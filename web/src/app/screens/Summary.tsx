// A finished split is one bill: a printed slip with the restaurant, everyone's share (tap a name for
// their dishes), how the total is made up, and whether it adds up. Nothing is said twice. Straight
// after finishing, the slip prints out of a receipt printer. A finished split is a record.

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import type { EarnedBadge } from "../../shared/achievements";
import { isBalanced, splitSession, type BillSplit, type BreakdownLine, type ParticipantBill } from "../../shared/billCalculator";
import { formatPaise } from "../../shared/money";
import { displayVenue, hasReceipt, occurredLabel, type BillSession } from "../../shared/model";
import { summaryText } from "../../shared/summaryText";
import { Confetti } from "../components/Confetti";
import { ReceiptPrinter } from "../components/ReceiptPrinter";
import { Avatar, Dbl, EmptyState, Icon, Leader, Perf, Tile, useToast, type IconName } from "../components/ui";
import { overviewCard, personCard, shareImages, shareText } from "../shareCards";
import { useStore } from "../store";

export function SummaryView({ session, celebrate, newBadges = [] }: { session: BillSession; celebrate?: boolean; newBadges?: EarnedBadge[] }) {
  const store = useStore();
  const reduce = useReducedMotion();
  const [open, setOpen] = useState<string | null>(null);
  const [finished, setFinished] = useState(!celebrate);
  const [toast, showToast] = useToast();
  if (!hasReceipt(session)) return <EmptyState icon="receipt" art="/art/receipt.webp" title="No bill yet" message="Scan the receipt and the split appears here." />;
  const split = splitSession(session);
  const youId = session.participants.find((p) => p.personId !== null && p.personId === store.you?.id)?.id;
  const slug = displayVenue(session).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "split";

  const shareAll = async () => shareImages([{ blob: await overviewCard(session, split), name: `${slug}.png` }]);
  const shareEach = async () => shareImages(await Promise.all(split.participants.map(async (b) => ({ blob: await personCard(session, b), name: `${slug}-${b.name.toLowerCase().replace(/\s+/g, "-")}.png` }))));
  const shareAsText = async () => { if ((await shareText(summaryText(session, split))) === "copied") showToast("Copied. Paste it anywhere."); };

  return (
    <div className="stack-6">
      <ReceiptPrinter print={!!celebrate} onFinished={() => setFinished(true)}>
        <Bill session={session} split={split} youId={youId} open={open} onToggle={(id) => setOpen(open === id ? null : id)} />
      </ReceiptPrinter>

      <AnimatePresence>
        {finished && (
          <motion.div key="after" className="stack-6" initial={celebrate && !reduce ? { opacity: 0, y: 16 } : false} animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 28 }}>
            {celebrate && <Confetti />}
            <div className="share-row">
              <button type="button" className="btn primary" onClick={() => void shareAll()}><Icon name="share" weight="bold" />Share</button>
              <button type="button" className="btn tinted" onClick={() => void shareEach()}><Icon name="people" />Each person</button>
              <button type="button" className="btn tinted square" aria-label="Share as text" onClick={() => void shareAsText()}><Icon name="text" /></button>
            </div>
            {newBadges.length > 0 && (
              <div className="stack-2">
                {newBadges.map((b, i) => (
                  <motion.div key={b.id} className="unlocked" initial={reduce ? false : { opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }}
                    transition={{ type: "spring", stiffness: 380, damping: 20, delay: 0.3 + i * 0.15 }}>
                    <Tile icon={b.icon as IconName} tone={b.tone} />
                    <span className="grow"><span className="t-cap c2 fw-bold block">Badge unlocked</span><span className="t-headline">{b.title}</span></span>
                    <Icon name="sparkle" weight="fill" className="tint" size={22} />
                  </motion.div>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
      {toast}
    </div>
  );
}

/** The whole bill on one slip: who owes what (each opens to their dishes), then how the total is made up. */
function Bill({ session, split, youId, open, onToggle }: { session: BillSession; split: BillSplit; youId?: string; open: string | null; onToggle: (id: string) => void }) {
  const balanced = isBalanced(split);
  const people = `${split.participants.length} ${split.participants.length === 1 ? "person" : "people"}`;
  return (
    <>
      <div className="head">
        <div className="venue">{displayVenue(session)}</div>
        <div className="when">{occurredLabel(session)} · {people}</div>
      </div>
      <Perf />
      <div className="rp-rows">
        {split.participants.map((bill) => (
          <PersonRow key={bill.participantId} bill={bill} you={bill.participantId === youId} open={open === bill.participantId} onToggle={() => onToggle(bill.participantId)} />
        ))}
        {split.unassigned && (
          <div className="rp-unclaimed">
            <div className="rp-row">
              <span className="rp-tray"><Icon name="tray" weight="fill" size={16} /></span>
              <span className="l">Unclaimed</span><span className="f" aria-hidden /><span className="a">{formatPaise(split.unassigned.total)}</span>
            </div>
            <p className="note">{split.unassignedItems.map((i) => i.name).join(", ")}. Their share of tax is included, so the totals still match the bill.</p>
          </div>
        )}
      </div>
      <Perf />
      <Leader title="Food" amount={split.foodTotal} />
      {split.taxTotal !== 0 && <Leader title="Taxes" amount={split.taxTotal} />}
      {split.includedTaxTotal !== 0 && <Leader title="Tax (already in prices)" amount={split.includedTaxTotal} tone="muted" />}
      {split.serviceTotal !== 0 && <Leader title="Service & other charges" amount={split.serviceTotal} />}
      {split.discountTotal !== 0 && <Leader title="Discounts" amount={split.discountTotal} tone="credit" />}
      {split.otherTotal !== 0 && <Leader title="Adjustments" amount={split.otherTotal} tone={split.otherTotal < 0 ? "credit" : undefined} />}
      <Dbl />
      <div className="leader grand"><span className="l">Total</span><span className="f" /><span className="a">{formatPaise(split.grandTotal)}</span></div>
      {split.printedGrandTotal !== null && split.reconciliation !== 0 && (
        <p className="note">Matched to the printed total of {formatPaise(split.printedGrandTotal)}. The {formatPaise(Math.abs(split.reconciliation))} difference was shared out proportionally.</p>
      )}
      <div className={`rp-check ${balanced ? "green" : "orange"}`}>
        <Icon name={balanced ? "seal" : "warning"} weight="fill" size={16} />
        {balanced ? "Everyone's shares add up to the bill exactly." : "Totals don't reconcile. Please check the bill."}
      </div>
    </>
  );
}

function PersonRow({ bill, you, open, onToggle }: { bill: ParticipantBill; you: boolean; open: boolean; onToggle: () => void }) {
  return (
    <div>
      <button type="button" className="rp-row rp-person" onClick={onToggle} aria-expanded={open}>
        <Avatar name={bill.name} colorIndex={bill.colorIndex} size={28} you={you} />
        <span className="l">{you ? "You" : bill.name}</span>
        <span className="f" aria-hidden />
        <span className="a">{formatPaise(bill.total)}</span>
        <Icon name={open ? "chevronUp" : "chevronDown"} className="chev" size={14} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="rp-detail" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}>
            <div className="rp-detail-in">
              {bill.itemLines.map((l, i) => <Line key={`i${i}`} line={l} />)}
              {bill.chargeLines.map((l, i) => <Line key={`c${i}`} line={l} />)}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Line({ line }: { line: BreakdownLine }) {
  // An "included" tax line is information, not an amount owed.
  return <Leader title={line.title} detail={line.detail} amount={line.amount} tone={line.role === "discount" ? "credit" : line.role === "included" ? "muted" : undefined} />;
}
