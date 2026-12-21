// The gradient cards' moving pattern: a halftone grid of soft white dots on a transparent canvas,
// laid over the brand gradient (the card's own CSS background). Ripples from two drifting points
// swell the dots as they pass, and the grid slides slowly on a slant. Kept subtle (Amjad: "without
// affecting the readability" of what sits on top). Cheap maths only, 30fps, paused off screen and in
// the background, still under reduced motion.

import { useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { startShader } from "./glsl";

export const GLOW_FRAGMENT = `precision mediump float;
uniform vec2 u_res; uniform float u_time;
varying vec2 v_uv;
vec2 rot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
void main() {
  float rows = 22.0;
  float cell = u_res.y / rows;                 // device pixels per dot
  float aspect = u_res.x / u_res.y;
  float t = u_time;
  vec2 drift = vec2(t * 0.22, t * 0.06);
  vec2 p = rot(v_uv * u_res / cell, 0.42) + drift;
  vec2 id = floor(p);
  vec2 f = fract(p) - 0.5;
  vec2 c = rot(id + 0.5 - drift, -0.42);       // this dot's centre on the card, in dot units

  // Two ripple sources wander across the card; their rings swell the dots they pass.
  vec2 s1 = vec2(rows * aspect * (0.75 + 0.2 * sin(t * 0.21)), rows * (0.8 + 0.15 * cos(t * 0.17)));
  vec2 s2 = vec2(rows * aspect * (0.2 + 0.25 * cos(t * 0.13)), rows * (0.15 + 0.2 * sin(t * 0.19)));
  float w1 = 0.5 + 0.5 * sin(length(c - s1) * 0.55 - t * 1.4);
  float w2 = 0.5 + 0.5 * sin(length(c - s2) * 0.42 - t * 1.1 + 1.7);
  float w = w1 * 0.6 + w2 * 0.4;
  w = w * w;

  float radius = mix(0.07, 0.4, w);
  float aa = 1.2 / cell;
  float dotMask = 1.0 - smoothstep(radius - aa, radius + aa, length(f));

  // Quiet on purpose: faint white dots, a little brighter on the ripple crests, fading toward the
  // bottom-left where the text sits. Premultiplied alpha: the gradient shows through everywhere else.
  float alpha = dotMask * mix(0.05, 0.2, w);
  alpha *= mix(0.45, 1.0, smoothstep(0.0, 1.0, v_uv.x * 0.6 + v_uv.y * 0.7));
  gl_FragColor = vec4(vec3(alpha), alpha);
}`;

export function AmbientGlow({ className }: { className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!canvas.current) return;
    const loop = startShader(canvas.current, GLOW_FRAGMENT, {
      scale: 0.75, fps: 30, still: !!reduce,
    });
    return () => loop?.destroy();
  }, [reduce]);
  return <canvas ref={canvas} className={className} aria-hidden />;
}
