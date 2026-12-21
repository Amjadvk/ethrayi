// Home: this month on a gradient card (with your streak and level), four quick ways in, the badge
// you're closest to, bills waiting to be read, recent activity, and groups to start with.

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { progressOf } from "../../shared/achievements";
import { splitSession } from "../../shared/billCalculator";
import { formatPaise } from "../../shared/money";
import { computedGrandTotal, displayTitle, displayVenue, occurredAt, type BillSession, type Group } from "../../shared/model";
import { installReceipt, receiptFrom } from "../../shared/scan";
import { BillCapture, ManualEntrySheet, usePhotoPicker, type CaptureSource } from "../components/BillCapture";
import { RollingMoney } from "../components/feedback";
import { greeting, mealTile } from "../components/meal";
import { Alert, Avatar, Icon, Notice, Screen, Tile } from "../components/ui";
import { AmbientGlow } from "../gl/AmbientGlow";
import { useOnline, usePending, type PendingScan } from "../pending";
import { useStore } from "../store";
import { useVoiceInput } from "../voiceInput";
import { AccountSheet } from "./AccountSheet";

const enter = (i: number) => ({ initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.05 * i, duration: 0.45, ease: [0.16, 1, 0.3, 1] as const } });

export function Home() {
  const store = useStore();
  const navigate = useNavigate();
  const voice = useVoiceInput();
  const reduce = useReducedMotion();
  const [accountOpen, setAccountOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The split waiting on a bill, and how the bill is coming in. */
  const [pending, setPending] = useState<{ session: BillSession; source: CaptureSource } | null>(null);

  const scan = (source: CaptureSource, group?: Group) =>
    setPending({ session: store.startSession(group ? store.members(group) : [], group?.name, group?.id ?? null), source });
  const photos = usePhotoPicker((image) => scan({ mode: "image", image }), setError);

  // The Scan button (on any tab) lands here with ?scan=1: open the camera straight away.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (params.get("scan") !== "1") return;
    setParams({}, { replace: true });
    scan({ mode: "camera" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const startOrder = () => { store.setFlow({ session: store.startSession(), step: "people", startsAtReview: false }); navigate("/split"); };
  const sayOrders = () => { voice.start(); store.setFlow({ session: store.startSession(), step: "people", startsAtReview: false }); navigate("/split", { state: { voice: true } }); };

  const queue = usePending();
  const online = useOnline();
  const [replacing, setReplacing] = useState<PendingScan | null>(null);
  const openReady = async (item: PendingScan) => {
    if (!item.reply) return;
    const { session } = installReceipt(item.session, receiptFrom(item.reply, item.source.text ?? ""), item.reply.matches);
    store.setFlow({ session, step: "review", startsAtReview: item.session.preOrders.length === 0 });
    await queue.remove(item.id);
    navigate("/split");
  };
  const tryOpen = (item: PendingScan) => {
    const busy = store.flow && (store.flow.session.preOrders.length > 0 || (store.flow.session.receipt?.items.length ?? 0) > 0);
    if (busy) setReplacing(item); else void openReady(item);
  };

  const youId = store.you?.id ?? null;
  const shareOf = (s: BillSession) => {
    const me = s.participants.find((p) => p.personId !== null && p.personId === youId);
    return me ? splitSession(s).participants.find((b) => b.participantId === me.id)?.total ?? null : null;
  };
  const recent = useMemo(() => [...store.history].sort((a, b) => occurredAt(b) - occurredAt(a)).slice(0, 6), [store.history]);
  const month = useMemo(() => {
    const now = new Date();
    const inMonth = store.history.filter((h) => { const d = new Date(occurredAt(h)); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); });
    let total = 0, yours = 0;
    for (const h of inMonth) { total += splitSession(h).grandTotal; yours += shareOf(h) ?? 0; }
    return { total, yours, bills: inMonth.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.history, youId]);
  const progress = useMemo(() => progressOf(store.history, youId), [store.history, youId]);
  const nextBadge = progress.badges.filter((b) => !b.earned).sort((a, b) => b.progress - a.progress)[0];
  const groups = store.rankedGroups(6);
  const name = store.you ? store.you.name.split(" ")[0]! : "Ethrayi";

  return (
    <Screen eyebrow={store.you ? greeting() : undefined} title={name} right={
      <button type="button" className="me-circle" aria-label="Account" onClick={() => setAccountOpen(true)}>
        {store.you ? <Avatar name={store.you.name} colorIndex={store.you.colorIndex} size={44} /> : <Icon name="person" weight="bold" />}
      </button>
    }>
      <div className="stack-6">
        {!online && <span className="offline-pill"><Icon name="cloudOff" weight="bold" />Offline. Scans are saved and read when you're back.</span>}
        {error && <Notice tone="error">{error}</Notice>}

        {/* This month, on the gradient card. */}
        <motion.section className="wallet" aria-label="This month" {...(reduce ? {} : enter(0))}>
          <AmbientGlow className="pattern" />
          <div className="row-flex">
            <span className="label grow">{new Date().toLocaleDateString("en-IN", { month: "long" })} · split together</span>
            {progress.stats.streakWeeks > 1 && <span className="badge glass"><Icon name="flame" weight="fill" />{progress.stats.streakWeeks}-week streak</span>}
          </div>
          <RollingMoney paise={month.total} className="amount" />
          <div className="sub">
            {month.bills ? <>Your share <b className="num">{formatPaise(month.yours)}</b> · {month.bills} {month.bills === 1 ? "bill" : "bills"}</> : "Nothing yet this month. Your first split starts the streak."}
          </div>
          <div className="foot">
            <button type="button" className="level-pill" onClick={() => navigate("/awards")} aria-label={`Level ${progress.level.number}, ${progress.level.title}. See awards`}>
              <span className="lv">{progress.level.number}</span>
              <span>{progress.level.title}</span>
              <span className="bar"><span style={{ width: `${Math.round(progress.level.progress * 100)}%` }} /></span>
            </button>
          </div>
        </motion.section>

        {/* Four ways in. Taking orders comes first: it's how most splits start. */}
        <motion.nav className="actions" aria-label="Start a split" {...(reduce ? {} : enter(1))}>
          <button type="button" className="qa primary" onClick={startOrder}><Tile icon="clipboard" />Take orders</button>
          <button type="button" className="qa" onClick={sayOrders}><Tile icon="mic" tone="pink" />Say orders</button>
          <button type="button" className="qa" onClick={() => scan({ mode: "camera" })}><Tile icon="camera" tone="blue" />Scan bill</button>
          <button type="button" className="qa" onClick={photos.open}><Tile icon="photos" tone="amber" />Photo</button>
        </motion.nav>

        {nextBadge && (
          <motion.button type="button" className="nudge" onClick={() => navigate("/awards")} {...(reduce ? {} : enter(2))}>
            <Tile icon={nextBadge.icon as never} tone={nextBadge.tone} />
            <span className="grow">
              <span className="t-cap c2 fw-bold block">Next badge</span>
              <span className="t-headline block">{nextBadge.title}</span>
              <span className="t-foot c2 block">{nextBadge.detail}</span>
              <span className="progress"><span style={{ width: `${Math.round(nextBadge.progress * 100)}%` }} /></span>
            </span>
            <Icon name="chevronRight" className="c3" />
          </motion.button>
        )}

        {queue.items.length > 0 && (
          <section>
            <div className="section-head"><h2>Waiting to be read</h2></div>
            <div className="group">
              {queue.items.map((item) => <WaitingRow key={item.id} item={item} online={online}
                onOpen={() => tryOpen(item)} onRetry={() => queue.retryNow(item.id)} onDelete={() => void queue.remove(item.id)} />)}
            </div>
          </section>
        )}

        {recent.length > 0 && (
          <section>
            <div className="section-head"><h2>Recent activity</h2><button type="button" className="link" onClick={() => navigate("/history")}>See all</button></div>
            <div className="group">
              {recent.map((s) => <ActivityRow key={s.id} session={s} share={shareOf(s)} onOpen={() => navigate(`/history/${s.id}`)} />)}
            </div>
          </section>
        )}

        {groups.length > 0 && (
          <section>
            <div className="section-head"><h2>Split with a group</h2></div>
            <div className="chips scroll">
              {groups.map((g) => (
                <button key={g.id} type="button" className="chip" onClick={() => scan({ mode: "camera" }, g)}>
                  <span className="avatar-stack">{store.members(g).slice(0, 3).map((p) => <Avatar key={p.id} name={p.name} colorIndex={p.colorIndex} size={28} />)}</span>
                  {g.name}
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      <AccountSheet open={accountOpen} onClose={() => setAccountOpen(false)} />
      <Alert open={!!replacing} title="Open this bill?" message="You have a split in progress. Opening this bill replaces it."
        actions={[{ label: "Cancel", role: "cancel", onClick: () => setReplacing(null) },
          { label: "Open", role: "destructive", onClick: () => { const item = replacing; setReplacing(null); if (item) void openReady(item); } }]} />
      {photos.input}
      <ManualEntrySheet open={typing} initialText="" onCancel={() => setTyping(false)} onDone={(text) => { setTyping(false); scan({ mode: "text", text }); }} />

      {pending && (
        <BillCapture source={pending.source} orders={[]} session={pending.session} onClose={() => setPending(null)}
          onSavedForLater={() => setPending(null)}
          onScanned={(reply, rawText) => {
            const { session } = installReceipt(pending.session, receiptFrom(reply, rawText), []);
            setPending(null);
            store.setFlow({ session, step: "review", startsAtReview: true });
            navigate("/split");
          }} />
      )}
    </Screen>
  );
}

/** A finished split in the activity list: meal tile, place, when and who, and what it cost you. */
export function ActivityRow({ session, share, onOpen }: { session: BillSession; share: number | null; onOpen: () => void }) {
  const total = session.receipt?.printedGrandTotal ?? (session.receipt ? computedGrandTotal(session.receipt) : 0);
  const { icon, tone } = mealTile(session);
  const when = new Date(occurredAt(session)).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return (
    <button type="button" className="row with-tile tall" onClick={onOpen}>
      <Tile icon={icon} tone={tone} />
      <span className="grow">
        <span className="title truncate">{displayVenue(session)}</span>
        <span className="t-foot c2 truncate block">{displayTitle(session)} · {when} · {session.participants.length} {session.participants.length === 1 ? "person" : "people"}</span>
      </span>
      <span className="right-col">
        <span className="amount">{formatPaise(share ?? total)}</span>
        {share !== null && <span className="t-cap c2 block">of {formatPaise(total)}</span>}
      </span>
    </button>
  );
}

/** A bill saved to be read later: its photo, who it's for, and where it's up to. */
function WaitingRow({ item, online, onOpen, onRetry, onDelete }: { item: PendingScan; online: boolean; onOpen: () => void; onRetry: () => void; onDelete: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const when = new Date(item.createdAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  const names = item.session.participants.map((p) => p.name.split(" ")[0]).slice(0, 3).join(", ");
  const status = item.status === "ready" ? <span className="tint fw-bold">Ready. Tap to split</span>
    : item.status === "reading" ? "Reading…"
    : item.status === "failed" ? <span className="orange">{item.lastError ?? "This photo couldn't be read."}</span>
    : online ? "Will try again shortly" : "Waiting for a connection";
  return (
    <div className="row">
      <button type="button" className="plain-button row-flex grow" onClick={item.status === "ready" ? onOpen : onRetry}
        aria-label={item.status === "ready" ? "Open this bill" : "Try reading this bill now"}>
        {item.source.imageDataUrl ? <img className="waiting-thumb" src={item.source.imageDataUrl} alt="" /> : <span className="waiting-thumb"><Icon name="text" /></span>}
        <span className="grow">
          <span className="title">Bill from {when}</span>
          {names && <span className="t-foot c2 block">{names}</span>}
          <span className="t-foot c2">{status}</span>
        </span>
        {item.status === "reading" ? <span className="spinner" /> : item.status === "ready" ? <Icon name="chevronRight" className="chev" /> : <Icon name="refresh" className="c3" size={20} />}
      </button>
      <button type="button" className="navbtn" aria-label="Delete this saved bill" onClick={() => setConfirm(true)}><Icon name="trash" size={20} /></button>
      <Alert open={confirm} title="Delete this saved bill?" message="The photo is removed from this phone."
        actions={[{ label: "Cancel", role: "cancel", onClick: () => setConfirm(false) }, { label: "Delete", role: "destructive", onClick: () => { setConfirm(false); onDelete(); } }]} />
    </div>
  );
}
