// A short burst of paper confetti for the moment a split is done: ~1.8s, then it removes itself.
// Plain 2D canvas (it's a few dozen particles), and nothing at all under reduced motion.

import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

const COLORS = ["#e8336d", "#f2543d", "#ff8c3a", "#ffd36b", "#8b5cf6", "#2f86c9"];

export function Confetti() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduce = useReducedMotion();
  const [gone, setGone] = useState(false);

  useEffect(() => {
    const c = canvas.current;
    if (!c || reduce) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = (c.width = window.innerWidth * dpr), h = (c.height = window.innerHeight * dpr);
    const parts = Array.from({ length: 90 }, (_, i) => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
      const speed = (9 + Math.random() * 9) * dpr;
      return {
        x: w * (0.3 + 0.4 * Math.random()), y: h * 0.42,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        size: (5 + Math.random() * 6) * dpr, rot: Math.random() * Math.PI, spin: (Math.random() - 0.5) * 0.3,
        color: COLORS[i % COLORS.length]!, flip: Math.random() * Math.PI,
      };
    });
    const started = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const t = (now - started) / 1000;
      ctx.clearRect(0, 0, w, h);
      for (const p of parts) {
        p.vy += 0.42 * dpr; p.vx *= 0.985; p.vy *= 0.985;
        p.x += p.vx; p.y += p.vy; p.rot += p.spin; p.flip += 0.18;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - Math.max(0, t - 1.1) / 0.7);
        ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, Math.cos(p.flip)); // paper turning over
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
        ctx.restore();
      }
      if (t < 1.8) raf = requestAnimationFrame(frame); else setGone(true);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [reduce]);

  if (reduce || gone) return null;
  return <canvas ref={canvas} className="confetti" aria-hidden />;
}
