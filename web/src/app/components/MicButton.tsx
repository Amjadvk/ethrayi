// The voice button, beside the bottom action where a thumb already is (Amjad: "the mic should be
// thumb friendly"). An optional hint floats above it until it's been used.

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { Icon } from "./ui";

export function MicButton({ onClick, hint }: { onClick: () => void; hint?: string | null }) {
  // The hint shows for a few seconds, then gets out of the way of whatever is behind it.
  const [showHint, setShowHint] = useState(!!hint);
  useEffect(() => {
    setShowHint(!!hint);
    if (!hint) return;
    const timer = setTimeout(() => setShowHint(false), 4500);
    return () => clearTimeout(timer);
  }, [hint]);
  return (
    <div className="mic-wrap">
      <AnimatePresence>
        {hint && showHint && (
          <motion.span className="mic-hint" initial={{ opacity: 0, y: 6, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 4 }}
            transition={{ type: "spring", stiffness: 420, damping: 26, delay: 0.4 }}>{hint}</motion.span>
        )}
      </AnimatePresence>
      <motion.button type="button" className="mic-fab" aria-label="Say the orders" whileTap={{ scale: 0.92 }} onClick={onClick}>
        <Icon name="mic" weight="fill" />
      </motion.button>
    </div>
  );
}
