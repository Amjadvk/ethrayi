// "Who's eating?" as a pile of friends. Everyone you've split with is a circle that falls into a
// heap with real physics (gravity, bounce, circles pushing each other apart). Tap one and it flies
// up to the table; fling them around for fun. Frequent friends are bigger, so they're easier to hit.
//
// A tiny engine written for this (circles only): gravity, wall and floor bounces, pairwise
// collisions with positional correction and impulses, friction, and sleep once the pile settles.
// Positions are written straight to each element's transform, never through React state.
//
// Each friend is a clay ball with a face (Amjad asked for something more creative than plain
// circles): the face is picked from their name, so it's always the same for the same person. They
// blink now and then, and look surprised while you're holding them.

import { useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ClayFace, ClayTrim, colorFor, Icon } from "./ui";

export interface PitItem {
  id: string;
  kind: "person" | "group";
  label: string;
  colorIndex?: number;
  /** 0..1: how often this person comes along. Bigger circles for frequent friends. */
  weight: number;
}

interface Body { id: string; x: number; y: number; vx: number; vy: number; r: number; held: boolean; inside: boolean }

const G = 2200, REST = 0.28, SUBSTEPS = 3, MIN_R = 26, MAX_R = 46;

export function PeoplePit({ items, onPick }: { items: PitItem[]; onPick: (item: PitItem, from: DOMRect) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const els = useRef(new Map<string, HTMLButtonElement>());
  const bodies = useRef(new Map<string, Body>());
  const size = useRef({ w: 320, h: 300 });
  const raf = useRef(0);
  const calm = useRef(0);
  const drag = useRef<{ id: string; dx: number; dy: number; lastX: number; lastY: number; lastT: number; moved: boolean; vx: number; vy: number } | null>(null);
  const suppressClick = useRef(false);
  const reduce = useReducedMotion();
  const [, setMeasured] = useState(0); // re-render after a resize so circle sizes follow

  /** Radius per item: by weight, then shrunk together so the pile fills about half the area. */
  const radii = (list: PitItem[]) => {
    const { w, h } = size.current;
    const base = list.map((it) => MIN_R + (MAX_R - MIN_R) * it.weight);
    const area = base.reduce((t, r) => t + Math.PI * r * r, 0);
    const fit = Math.min(1, Math.sqrt((0.5 * w * h) / Math.max(area, 1)));
    return base.map((r) => Math.max(18, r * fit));
  };

  const paint = () => {
    for (const b of bodies.current.values()) {
      const el = els.current.get(b.id);
      if (el) el.style.transform = `translate3d(${b.x - b.r}px, ${b.y - b.r}px, 0)`;
    }
  };

  const step = (dt: number) => {
    const { w, h } = size.current;
    const list = [...bodies.current.values()];
    for (const b of list) {
      if (b.held) continue;
      b.vy += G * dt;
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (b.y + b.r > h) { b.y = h - b.r; b.vy *= -REST; b.vx *= 0.9; }
      if (b.x - b.r < 0) { b.x = b.r; b.vx *= -REST; b.vy *= 0.97; }
      if (b.x + b.r > w) { b.x = w - b.r; b.vx *= -REST; b.vy *= 0.97; }
      // A ceiling too, once a circle has dropped in: a hard fling mustn't send it out the top.
      if (b.y - b.r > 0) b.inside = true;
      if (b.inside && b.y - b.r < 0) { b.y = b.r; b.vy *= -REST; }
      b.vx *= 0.998; b.vy *= 0.998;
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!, c = list[j]!;
        const dx = c.x - a.x, dy = c.y - a.y, min = a.r + c.r;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, overlap = min - d;
        const wa = a.held ? 0 : c.held ? 1 : 0.5, wc = c.held ? 0 : a.held ? 1 : 0.5;
        a.x -= nx * overlap * wa; a.y -= ny * overlap * wa;
        c.x += nx * overlap * wc; c.y += ny * overlap * wc;
        const vn = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
        if (vn < 0) {
          const j = (-(1 + REST) * vn) / 2;
          if (!a.held) { a.vx -= j * nx; a.vy -= j * ny; }
          if (!c.held) { c.vx += j * nx; c.vy += j * ny; }
          // A little friction between circles, so the heap settles instead of sliding forever.
          const tx = -ny, ty = nx, vt = (c.vx - a.vx) * tx + (c.vy - a.vy) * ty;
          if (!a.held) { a.vx += vt * tx * 0.05; a.vy += vt * ty * 0.05; }
          if (!c.held) { c.vx -= vt * tx * 0.05; c.vy -= vt * ty * 0.05; }
        }
      }
    }
  };

  const loop = () => {
    for (let s = 0; s < SUBSTEPS; s++) step(1 / 60 / SUBSTEPS);
    paint();
    const moving = [...bodies.current.values()].some((b) => b.held || Math.abs(b.vx) + Math.abs(b.vy) > 8);
    calm.current = moving ? 0 : calm.current + 1;
    raf.current = calm.current > 45 ? 0 : requestAnimationFrame(loop); // asleep until something changes
  };
  const wake = () => { calm.current = 0; if (!raf.current) raf.current = requestAnimationFrame(loop); };

  // Keep bodies in step with the items: new ones drop in from above, picked ones leave.
  useLayoutEffect(() => {
    const r = radii(items);
    const live = new Set(items.map((i) => i.id));
    for (const id of [...bodies.current.keys()]) if (!live.has(id)) bodies.current.delete(id);
    const { w, h } = size.current;
    let fresh = 0;
    items.forEach((it, i) => {
      const existing = bodies.current.get(it.id);
      if (existing) { existing.r = r[i]!; return; }
      bodies.current.set(it.id, {
        id: it.id, r: r[i]!, held: false, inside: false,
        x: r[i]! + Math.random() * Math.max(1, w - 2 * r[i]!),
        y: -r[i]! - fresh++ * 38 - Math.random() * 40,     // a cascade: later ones fall from higher up
        vx: (Math.random() - 0.5) * 120, vy: 0,
      });
    });
    if (reduce) { for (let k = 0; k < 400; k++) step(1 / 60 / SUBSTEPS); paint(); return; } // settle instantly
    void h;
    paint();
    wake();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, reduce]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => { size.current = { w: el.clientWidth, h: el.clientHeight }; setMeasured((n) => n + 1); wake(); };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => { ro.disconnect(); cancelAnimationFrame(raf.current); raf.current = 0; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Drag and fling ------------------------------------------------------------------------
  const local = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const down = (e: React.PointerEvent, id: string) => {
    const b = bodies.current.get(id); if (!b) return;
    const p = local(e);
    drag.current = { id, dx: p.x - b.x, dy: p.y - b.y, lastX: p.x, lastY: p.y, lastT: performance.now(), moved: false, vx: 0, vy: 0 };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    els.current.get(id)?.classList.add("grabbed");
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const b = bodies.current.get(d.id); if (!b) return;
    const p = local(e), now = performance.now();
    if (!d.moved && Math.hypot(p.x - d.lastX, p.y - d.lastY) < 8) return;
    d.moved = true; b.held = true;
    const dt = Math.max(1, now - d.lastT) / 1000;
    d.vx = (p.x - d.lastX) / dt; d.vy = (p.y - d.lastY) / dt;
    d.lastX = p.x; d.lastY = p.y; d.lastT = now;
    b.x = p.x - d.dx; b.y = p.y - d.dy;
    wake();
  };
  const up = () => {
    const d = drag.current; drag.current = null;
    if (!d) return;
    els.current.get(d.id)?.classList.remove("grabbed");
    const b = bodies.current.get(d.id);
    if (d.moved && b) {
      b.held = false; b.inside = true;
      const clamp = (v: number) => Math.max(-2600, Math.min(2600, v));
      b.vx = clamp(d.vx); b.vy = clamp(d.vy); // fling
      suppressClick.current = true;
      wake();
    }
  };

  const sizes = radii(items);
  return (
    <div className="pit" ref={box} aria-label="People you can add">
      {items.map((it, i) => {
        const color = it.kind === "person" ? colorFor(it.colorIndex ?? 0) : undefined;
        const r = sizes[i]!;
        return (
          <button key={it.id} type="button" className={`bubble ${it.kind}`}
            ref={(el) => { if (el) els.current.set(it.id, el); else els.current.delete(it.id); }}
            style={{ width: r * 2, height: r * 2, ["--c" as string]: color, fontSize: Math.max(11, r * 0.44) }}
            aria-label={it.kind === "group" ? `Add ${it.label}` : `Add ${it.label} to the table`}
            onPointerDown={(e) => down(e, it.id)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
            onClick={(e) => {
              if (suppressClick.current) { suppressClick.current = false; return; }
              onPick(it, (e.currentTarget as HTMLElement).getBoundingClientRect());
            }}>
            {it.kind === "group" ? <Icon name="group" weight="fill" /> : <><ClayTrim name={it.label} /><ClayFace name={it.label} /></>}
            <span className="bubble-name">{it.label.split(" ")[0]}</span>
          </button>
        );
      })}
    </div>
  );
}
