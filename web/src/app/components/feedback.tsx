// Micro-interaction helpers: a light haptic tick, and amounts that roll to their new value.

import { animate, useMotionValue, useMotionValueEvent, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { formatPaise } from "../../shared/money";

let hapticLabel: HTMLLabelElement | null = null;

/** A light tap of the Taptic Engine. iPhone Safari (iOS 18+) has no vibration API, but toggling a
 *  native `switch` checkbox plays a haptic; a hidden one, clicked during the user's own tap, gives
 *  the same tick. Everywhere else this does nothing, and that is fine. */
export function haptic() {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) { navigator.vibrate?.(8); return; }
    if (!hapticLabel) {
      hapticLabel = document.createElement("label");
      hapticLabel.setAttribute("aria-hidden", "true");
      hapticLabel.style.cssText = "position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("switch", "");
      input.tabIndex = -1;
      hapticLabel.appendChild(input);
      document.body.appendChild(hapticLabel);
    }
    hapticLabel.click();
  } catch { /* never let feedback break an action */ }
}

/** Shows an amount that rolls from its previous value to the new one. Only the display moves:
 *  the number it lands on is the exact paise value it was given. */
export function RollingMoney({ paise, className, from, duration = 0.45 }: { paise: number; className?: string; from?: number; duration?: number }) {
  const reduce = useReducedMotion();
  const value = useMotionValue(from ?? paise);
  const [shown, setShown] = useState(from ?? paise);
  useMotionValueEvent(value, "change", (v) => setShown(Math.round(v)));
  useEffect(() => {
    if (reduce) { value.set(paise); setShown(paise); return; }
    const controls = animate(value, paise, { duration, ease: [0.16, 1, 0.3, 1], onComplete: () => setShown(paise) });
    return () => controls.stop();
  }, [paise, reduce, value]);
  // Screen readers get the real amount, never a number mid-roll.
  return <span className={`num ${className ?? ""}`} aria-label={formatPaise(paise)}>{formatPaise(shown)}</span>;
}
