// The component kit: web equivalents of the iOS controls the app is built from. Motion is used only
// where it explains something — a sheet rising from below, a toast arriving, a segment sliding.

import {
  ArrowSquareOutIcon, ArrowsClockwiseIcon, CameraIcon, CaretDownIcon, CaretLeftIcon, CaretRightIcon, CaretUpIcon, CheckCircleIcon,
  CheckIcon, CircleIcon, ClipboardTextIcon, ClockCounterClockwiseIcon, CopyIcon, DotsThreeCircleIcon, ExportIcon, HouseIcon,
  ImagesIcon, KeyIcon, LightningIcon, LightningSlashIcon, MagnifyingGlassIcon, MinusIcon, PencilSimpleIcon, PlusCircleIcon,
  PlusIcon, QuestionIcon, ReceiptIcon, SealCheckIcon, SignOutIcon, SparkleIcon, TextAlignLeftIcon, TrashIcon, TrayIcon,
  UserCircleIcon, UserIcon, UserPlusIcon, MicrophoneIcon, StopIcon, LockIcon, DownloadSimpleIcon, UploadSimpleIcon, CpuIcon,
  ForkKnifeIcon, CrownIcon, FireIcon, MoonIcon, SunIcon, CalendarIcon, HeartIcon, TrophyIcon, CoffeeIcon, BowlFoodIcon,
  MoonStarsIcon, CookieIcon, CoinsIcon, LockSimpleIcon, FlameIcon, StarIcon, BellIcon, UsersIcon, UsersThreeIcon, WarningIcon, XIcon, CloudSlashIcon, HourglassMediumIcon, ScanSmileyIcon,
  type Icon as PhosphorIcon, type IconWeight,
} from "@phosphor-icons/react";
import { AnimatePresence, motion, useDragControls, useReducedMotion, type PanInfo } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { formatPaise } from "../../shared/money";

// --- Icons ----------------------------------------------------------------------------------------

const ICONS = {
  camera: CameraIcon, photos: ImagesIcon, text: TextAlignLeftIcon, personPlus: UserPlusIcon, people: UsersIcon, group: UsersThreeIcon,
  home: HouseIcon, history: ClockCounterClockwiseIcon, chevronRight: CaretRightIcon, chevronLeft: CaretLeftIcon, chevronDown: CaretDownIcon,
  chevronUp: CaretUpIcon, checkCircle: CheckCircleIcon, circle: CircleIcon, check: CheckIcon, pencil: PencilSimpleIcon, tray: TrayIcon,
  question: QuestionIcon, seal: SealCheckIcon, warning: WarningIcon, share: ExportIcon, more: DotsThreeCircleIcon, plus: PlusIcon,
  plusCircle: PlusCircleIcon, x: XIcon, torch: LightningIcon, torchOff: LightningSlashIcon, search: MagnifyingGlassIcon, trash: TrashIcon,
  refresh: ArrowsClockwiseIcon, receipt: ReceiptIcon, person: UserIcon, account: UserCircleIcon, clipboard: ClipboardTextIcon,
  copy: CopyIcon, key: KeyIcon, cloudOff: CloudSlashIcon, clock: HourglassMediumIcon, minus: MinusIcon, external: ArrowSquareOutIcon, signOut: SignOutIcon, sparkle: SparkleIcon,
  mic: MicrophoneIcon, stop: StopIcon, lock: LockIcon, download: DownloadSimpleIcon, upload: UploadSimpleIcon, chip: CpuIcon,
  forkKnife: ForkKnifeIcon, crown: CrownIcon, fire: FireIcon, moon: MoonIcon, sun: SunIcon, calendar: CalendarIcon, heart: HeartIcon,
  lightning: LightningIcon, trophy: TrophyIcon, coffee: CoffeeIcon, bowl: BowlFoodIcon, moonStars: MoonStarsIcon, cookie: CookieIcon,
  coins: CoinsIcon, locked: LockSimpleIcon, flame: FlameIcon, star: StarIcon, bell: BellIcon, faceId: ScanSmileyIcon,
} satisfies Record<string, PhosphorIcon>;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size, weight = "regular", className }: { name: IconName; size?: number; weight?: IconWeight; className?: string }) {
  const Glyph = ICONS[name];
  return <Glyph size={size} weight={weight} className={className} aria-hidden />;
}

// --- People ---------------------------------------------------------------------------------------

/** Avatar hues: distinct from each other and from the brand gradient, and every one at least 4.5:1
 *  against white initials and names (Amjad found the lighter set hard to read in the people pile). */
export const PALETTE = ["#1f7a5f", "#4b55d6", "#c2336b", "#2266a8", "#7044d4", "#3a7d33", "#b05f17", "#6b5c58"];
export const colorFor = (index: number) => PALETTE[((index % PALETTE.length) + PALETTE.length) % PALETTE.length]!;

/** A friend as a little clay ball with a face (no initials): the same face and trim as in the
 *  Who's eating pile, picked from the name, so a person looks the same everywhere. */
export function Avatar({ name, colorIndex, size = 32, you }: { name: string; colorIndex: number; size?: number; you?: boolean }) {
  return (
    <span className={`avatar${you ? " you" : ""}`} aria-hidden style={{ width: size, height: size, fontSize: size * 0.23, backgroundColor: colorFor(colorIndex) }}>
      <ClayTrim name={name} /><ClayFace name={name} />
    </span>
  );
}

function nameHash(name: string) {
  let hash = 0;
  for (const ch of name.trim().toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash;
}

const EYES = ["dot", "happy", "dot", "wink", "dot", "sleepy"] as const;
const MOUTHS = ["smile", "grin", "smile", "small", "grin"] as const;

/** A little clay face, chosen from the name so each friend always looks the same. */
export function ClayFace({ name }: { name: string }) {
  const hash = nameHash(name);
  const eyes = EYES[hash % EYES.length]!;
  const mouth = MOUTHS[(hash >>> 3) % MOUTHS.length]!;
  return (
    <span className="face" data-eyes={eyes} data-mouth={mouth} style={{ ["--blink" as string]: `${(hash % 50) / 10}s` }} aria-hidden>
      <i className="eye l" /><i className="eye r" /><i className="mouth" /><i className="cheek l" /><i className="cheek r" />
    </span>
  );
}

const TRIMS = ["none", "sprout", "bow", "tuft", "star", "none", "drop", "crown"] as const;

/** A small bit of art on top of the ball (a sprout, a bow, a curl of hair…), also from the name. */
export function ClayTrim({ name }: { name: string }) {
  const trim = TRIMS[(nameHash(name) >>> 6) % TRIMS.length]!;
  if (trim === "none") return null;
  return (
    <svg className="trim" viewBox="0 0 100 100" aria-hidden>
      {trim === "sprout" && <>
        <path d="M50 22 C50 16 50 12 50 8" stroke="#2f6b2a" strokeWidth="3.5" strokeLinecap="round" fill="none" />
        <path d="M50 12 C40 2 28 6 30 14 C38 18 46 16 50 12Z" fill="#7cc35a" />
        <path d="M50 10 C58 -1 72 3 70 11 C62 16 54 14 50 10Z" fill="#9bd970" />
      </>}
      {trim === "bow" && <g transform="rotate(-18 72 18)">
        <path d="M72 18 L58 9 C54 7 52 10 52 18 C52 26 54 29 58 27Z" fill="#ff7aa8" />
        <path d="M72 18 L86 9 C90 7 92 10 92 18 C92 26 90 29 86 27Z" fill="#ff7aa8" />
        <circle cx="72" cy="18" r="5" fill="#ff4f8b" />
      </g>}
      {trim === "tuft" && <path d="M36 14 C40 2 50 4 48 12 C54 0 66 4 62 14 C58 10 52 12 50 16 C46 11 40 11 36 14Z" fill="rgba(25,10,14,0.55)" />}
      {trim === "star" && <path d="M26 8 L29.5 16 L38 16.8 L31.5 22.4 L33.5 30.8 L26 26.4 L18.5 30.8 L20.5 22.4 L14 16.8 L22.5 16Z" fill="#ffd34d" stroke="#e8a317" strokeWidth="1.5" strokeLinejoin="round" />}
      {trim === "drop" && <path d="M76 10 C76 10 68 20 68 25 C68 29.5 71.6 33 76 33 C80.4 33 84 29.5 84 25 C84 20 76 10 76 10Z" fill="#8fd3ff" stroke="#fff" strokeOpacity="0.6" strokeWidth="1.5" />}
      {trim === "crown" && <path d="M36 20 L38 8 L45 14 L50 5 L55 14 L62 8 L64 20Z" fill="#ffd34d" stroke="#e8a317" strokeWidth="1.5" strokeLinejoin="round" />}
    </svg>
  );
}

// --- Screens and navigation -----------------------------------------------------------------------

/** A screen. With a large title (the default) there is no top bar: the buttons sit in a row above
 *  the title (or beside it, when there's nothing on the left) and everything scrolls away with the
 *  page, so the title is shown once (Amjad: a second copy in a frosted bar was noise). `eyebrow` is a
 *  small line above the title ("Good evening,"). Screens without a large title keep a compact bar. */
export function Screen({ title, eyebrow, large = true, left, right, children, flow }: {
  title: string; eyebrow?: string; large?: boolean; left?: ReactNode; right?: ReactNode; children: ReactNode; flow?: boolean;
}) {
  const content = <main className={`content${flow ? " flow" : ""}`}>{children}</main>;
  if (large) return (
    <div className="screen">
      <div className="safe-top" aria-hidden />
      {left && (
        <div className="screen-bar">
          <div className="left">{left}</div>
          <div className="right">{right}</div>
        </div>
      )}
      <header className={`screen-head${left ? " under-bar" : ""}`}>
        <h1 className="t-large">{eyebrow && <span className="sub t-sub c2 fw-bold">{eyebrow}</span>}{title}</h1>
        {!left && right}
      </header>
      {content}
    </div>
  );
  return (
    <div className="screen">
      <header className="nav">
        <div className="left">{left}</div>
        <div className="title truncate">{title}</div>
        <div className="right">{right}</div>
      </header>
      {content}
    </div>
  );
}

export type Tone = "brand" | "amber" | "green" | "blue" | "violet" | "pink";

/** A colour-coded rounded square holding an icon (activity rows, quick actions, badges). */
export function Tile({ icon, tone = "brand", size, weight = "fill" }: { icon: IconName; tone?: Tone; size?: "sm" | "lg"; weight?: IconWeight }) {
  return <span className={`tile${size ? ` ${size}` : ""}`} data-tone={tone} aria-hidden><Icon name={icon} weight={weight} /></span>;
}

export function NavButton({ children, onClick, bold, disabled, label, circle }: {
  children: ReactNode; onClick: () => void; bold?: boolean; disabled?: boolean; label?: string; circle?: boolean;
}) {
  return (
    <button type="button" className={`navbtn${bold ? " bold" : ""}${circle ? " circle" : ""}`} onClick={onClick} disabled={disabled} aria-label={label}>
      {circle ? <span>{children}</span> : children}
    </button>
  );
}

// --- Sheets (swipe down to dismiss) ---------------------------------------------------------------

export function Sheet({ open, title, left, right, footer, onDismiss, children }: {
  open: boolean; title: string; left?: ReactNode; right?: ReactNode; onDismiss: () => void; children: ReactNode;
  /** Stays pinned under the scrolling body (the sheet's main actions). */
  footer?: ReactNode;
}) {
  const reduce = useReducedMotion();
  const drag = useDragControls();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onDismiss(); };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; };
  }, [open, onDismiss]);

  const onDragEnd = (_: unknown, info: PanInfo) => { if (info.offset.y > 110 || info.velocity.y > 600) onDismiss(); };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="scrim" onClick={onDismiss} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
          <motion.div className="sheet" role="dialog" aria-modal="true" aria-label={title}
            initial={reduce ? { opacity: 0 } : { y: "100%" }} animate={reduce ? { opacity: 1 } : { y: 0 }} exit={reduce ? { opacity: 0 } : { y: "100%" }}
            transition={{ type: "spring", stiffness: 420, damping: 40, mass: 0.9 }}
            drag={reduce ? false : "y"} dragControls={drag} dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.7 }} onDragEnd={onDragEnd}>
            {/* The top edge (grabber + title bar) drags the sheet; the body scrolls normally. */}
            <div className="sheet-top" onPointerDown={(e) => { if (!(e.target as Element).closest("button")) drag.start(e); }}>
              <div className="grabber" />
              <div className="sheet-nav">
                <div className="left">{left}</div>
                <div className="title truncate">{title}</div>
                <div className="right">{right}</div>
              </div>
            </div>
            <div className={`body${footer ? " has-footer" : ""}`}>{children}</div>
            {footer && <div className="sheet-footer">{footer}</div>}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

// --- Alerts, menus, toasts ------------------------------------------------------------------------

export interface AlertAction { label: string; role?: "cancel" | "destructive"; onClick: () => void }

/** Like SwiftUI's .alert — used instead of a dialog with only destructive buttons. */
export function Alert({ open, title, message, actions }: { open: boolean; title: string; message?: string; actions: AlertAction[] }) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="scrim over" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
          <motion.div className="alert" role="alertdialog" aria-modal="true" aria-label={title}
            initial={{ opacity: 0, scale: 1.1, x: "-50%", y: "-50%" }} animate={{ opacity: 1, scale: 1, x: "-50%", y: "-50%" }}
            exit={{ opacity: 0, scale: 0.96, x: "-50%", y: "-50%" }} transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}>
            <div className="text"><strong>{title}</strong>{message && <p>{message}</p>}</div>
            <div className="buttons">
              {actions.map((a) => (
                <button key={a.label} type="button" className={a.role === "destructive" ? "destructive" : a.role === "cancel" ? "bold" : ""} onClick={a.onClick}>{a.label}</button>
              ))}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

export interface MenuItem { label: string; icon?: IconName; destructive?: boolean; onClick: () => void }

/** A pull-down menu anchored to its button, like a SwiftUI Menu. */
export function Menu({ icon = "more", label, items }: { icon?: IconName; label: string; items: MenuItem[] }) {
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const open = () => {
    const rect = button.current!.getBoundingClientRect();
    setAnchor({ top: rect.bottom + 6, right: Math.max(12, window.innerWidth - rect.right) });
  };
  return (
    <>
      <button ref={button} type="button" className="navbtn" aria-label={label} aria-haspopup="menu" aria-expanded={!!anchor} onClick={open}>
        <Icon name={icon} />
      </button>
      <AnimatePresence>
        {anchor && (
          <>
            <div className="scrim clear" onClick={() => setAnchor(null)} />
            <motion.div className="menu-pop" role="menu" style={{ top: anchor.top, right: anchor.right }}
              initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}>
              {items.map((item) => (
                <button key={item.label} type="button" role="menuitem" className={item.destructive ? "destructive" : ""} onClick={() => { setAnchor(null); item.onClick(); }}>
                  {item.label}{item.icon && <Icon name={item.icon} />}
                </button>
              ))}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}

export function useToast(): [ReactNode, (message: string) => void] {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 2200);
    return () => clearTimeout(timer);
  }, [message]);
  const node = (
    <AnimatePresence>
      {message && (
        <motion.div className="toast" role="status" initial={{ opacity: 0, y: 16, x: "-50%" }} animate={{ opacity: 1, y: 0, x: "-50%" }} exit={{ opacity: 0, y: 8, x: "-50%" }}>
          <Icon name="checkCircle" weight="fill" />{message}
        </motion.div>
      )}
    </AnimatePresence>
  );
  return [node, setMessage];
}

// --- Controls -------------------------------------------------------------------------------------

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="toggle">
      <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

export function Stepper({ value, onChange, min = 0, max = 99, label = "Quantity" }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label?: string }) {
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={`Decrease ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}><Icon name="minus" weight="bold" /></button>
      <button type="button" aria-label={`Increase ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}><Icon name="plus" weight="bold" /></button>
    </span>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const el = wrap.current?.querySelector<HTMLButtonElement>(`button[data-value="${value}"]`);
    if (el) setThumb({ left: el.offsetLeft, width: el.offsetWidth });
  }, [value, options.length]);
  return (
    <div className="segmented" role="tablist" ref={wrap}>
      {thumb && <motion.div className="thumb" initial={false} animate={thumb} transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
      {options.map((o) => (
        <button key={o.value} data-value={o.value} type="button" role="tab" aria-selected={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

// --- The receipt motif ----------------------------------------------------------------------------

export function ReceiptCard({ children, tight }: { children: ReactNode; tight?: boolean }) {
  return <div className="receipt-wrap"><div className={`receipt${tight ? " tight" : ""}`}>{children}</div></div>;
}
export const Perf = () => <div className="perf" role="separator" />;
export const Dbl = () => <div className="dbl" aria-hidden />;

/** A printed line: label left, amount right, dot leaders between. */
export function Leader({ title, detail, amount, tone, signed }: { title: ReactNode; detail?: ReactNode; amount: number; tone?: "muted" | "credit"; signed?: boolean }) {
  return (
    <div className={`leader${tone ? ` ${tone}` : ""}`}>
      <span className="l">{title}{detail ? <span className="d">{detail}</span> : null}</span>
      <span className="f" aria-hidden />
      <span className="a">{formatPaise(amount, { showsSign: signed })}</span>
    </div>
  );
}

// --- States ---------------------------------------------------------------------------------------

export function EmptyState({ icon, art, title, message, action }: { icon: IconName; art?: string; title: string; message: string; action?: ReactNode }) {
  return (
    <div className="empty">
      {art ? <img className="art" src={art} alt="" /> : <span className="glyph"><Icon name={icon} /></span>}
      <strong>{title}</strong>
      <span className="msg">{message}</span>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Notice({ children, tone = "caution" }: { children: ReactNode; tone?: "caution" | "error" | "ok" }) {
  return (
    <div className={`notice${tone === "caution" ? "" : ` ${tone}`}`} role={tone === "error" ? "alert" : "status"}>
      <Icon name={tone === "ok" ? "checkCircle" : "warning"} weight="fill" /><div>{children}</div>
    </div>
  );
}

/** Dish and name fields: autocorrect turned "Coca Cola" into "Cocoa Cola" on iOS. */
export const noAutocorrect = { autoCorrect: "off", spellCheck: false } as const;
