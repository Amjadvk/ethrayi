// The bill as one printed slip. Straight after a split, a receipt printer prints it: the paper feeds
// out (0.9 s), tears off, the printer drops away and a "Split" stamp lands, ~1.6 s in all (colleagues
// found the old vending machine slow). A tap skips; instant under reduced motion. Opened later from
// History, the same slip is simply there, already printed.

import { AnimatePresence, motion, useAnimate, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { printerBuzz, sfx, tear } from "../sound";
import { haptic } from "./feedback";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FEED_S = 0.9;

export function ReceiptPrinter({ print, onFinished, children }: { print: boolean; onFinished?: () => void; children: ReactNode }) {
  const reduce = useReducedMotion();
  const animated = print && !reduce;
  const [scope, animate] = useAnimate();
  const paper = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<"printing" | "torn" | "done">(animated ? "printing" : "done");
  const done = useRef(!animated);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    setPhase("done");
    onFinished?.();
  };

  useEffect(() => {
    if (!animated) { onFinished?.(); return; }
    let alive = true; // React may run this twice in development; a tap also ends it
    const stopped = () => !alive || done.current;
    const run = async () => {
      const slip = paper.current;
      if (!slip) return finish();
      // Line by line: the paper feeds in short bursts, like a thermal printer.
      printerBuzz(FEED_S);
      const steps = 6;
      const ticks = setInterval(haptic, (FEED_S * 1000) / steps);
      await animate(slip, { y: Array.from({ length: steps + 1 }, (_, i) => `${-100 + (100 * i) / steps}%`) },
        { duration: FEED_S, ease: "easeOut", times: Array.from({ length: steps + 1 }, (_, i) => Math.pow(i / steps, 0.85)) });
      clearInterval(ticks);
      if (stopped()) return;
      // Torn off: a tug, the printer drops away, the slip settles.
      tear(); haptic();
      await animate(slip, { y: -8, rotate: -1.2 }, { duration: 0.09, ease: "easeOut" });
      if (stopped()) return;
      setPhase("torn");
      await animate(slip, { y: 0, rotate: 0 }, { type: "spring", stiffness: 520, damping: 22 });
      if (stopped()) return;
      await wait(60);
      void sfx("done");
      finish();
    };
    void run();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const printing = phase === "printing";
  return (
    <div className="rp-stage" ref={scope} onClickCapture={printing ? (e) => { e.stopPropagation(); finish(); } : undefined}>
      <AnimatePresence initial={false}>
        {printing && (
          <motion.div key="printer" className="rp-printer printing" aria-hidden
            exit={{ height: 0, opacity: 0, y: -20, marginBottom: 0, transition: { duration: 0.26, ease: [0.4, 0, 1, 1] } }}>
            <span className="rp-led" />
            <span className="rp-slot" />
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div layout={animated} className={`rp-mouth${printing ? "" : " free"}`} transition={{ type: "spring", stiffness: 420, damping: 34 }}>
        <div ref={paper} className="rp-paper" style={printing ? { transform: "translateY(-100%)" } : undefined}>
          {children}
          <motion.span className="rp-stamp" aria-hidden initial={false}
            animate={printing ? { opacity: 0, scale: 1.8, rotate: -18 } : { opacity: 1, scale: 1, rotate: -8 }}
            transition={animated ? { type: "spring", stiffness: 460, damping: 17, delay: 0.05 } : { duration: 0 }}>Split</motion.span>
        </div>
      </motion.div>
    </div>
  );
}
