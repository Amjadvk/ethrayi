// The reading effect: the bill photo under a sweeping light that "digitises" it. Above the line, the
// photo's own ink strokes (found with a Sobel edge filter) glow; below, the photo waits, dimmed.
// When reading finishes, the whole bill lights up at once.

import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { AmbientGlow } from "./AmbientGlow";
import { rgb, startShader } from "./glsl";

export const SCAN_FRAGMENT = `precision mediump float;
uniform sampler2D u_tex; uniform vec2 u_res; uniform vec2 u_texRes;
uniform float u_time; uniform float u_done; uniform vec3 u_a; uniform vec3 u_b;
varying vec2 v_uv;

// Fit the photo to the screen like object-fit: cover.
vec2 cover(vec2 uv) {
  float rs = u_res.x / u_res.y, ri = u_texRes.x / u_texRes.y;
  vec2 s = rs < ri ? vec2(rs / ri, 1.0) : vec2(1.0, ri / rs);
  return (uv - 0.5) * s + 0.5;
}
float luma(vec2 uv) { return dot(texture2D(u_tex, uv).rgb, vec3(0.299, 0.587, 0.114)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  // The light sweeps top to bottom every 2.6s, easing in and out.
  float t = fract(u_time / 2.6);
  float e = t * t * (3.0 - 2.0 * t);
  float lineY = 1.12 - e * 1.24;
  float d = v_uv.y - lineY;                       // > 0: already read
  float near = exp(-abs(d) * 38.0) * (1.0 - u_done);

  // A faint refraction where the light passes.
  vec2 uv = cover(v_uv) + vec2(sin(v_uv.y * 90.0 + u_time * 7.0) * 0.0025 * near, 0.0);
  vec3 photo = texture2D(u_tex, uv).rgb;

  // Edges of the printed ink.
  vec2 px = 1.25 / u_texRes;
  float tl = luma(uv + px * vec2(-1.0,  1.0)), tc = luma(uv + px * vec2(0.0,  1.0)), tr = luma(uv + px * vec2(1.0,  1.0));
  float ml = luma(uv + px * vec2(-1.0,  0.0)),                                        mr = luma(uv + px * vec2(1.0,  0.0));
  float bl = luma(uv + px * vec2(-1.0, -1.0)), bc = luma(uv + px * vec2(0.0, -1.0)), br = luma(uv + px * vec2(1.0, -1.0));
  float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
  float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);
  float ink = clamp(length(vec2(gx, gy)) * 2.4, 0.0, 1.0);

  float read = max(smoothstep(-0.01, 0.03, d), u_done);
  vec3 waiting = photo * 0.32;
  vec3 glowInk = mix(u_a, vec3(1.0, 0.94, 0.9), 0.35 + 0.35 * u_done);
  vec2 cell = fract(gl_FragCoord.xy / 9.0) - 0.5;
  float grid = smoothstep(0.09, 0.0, length(cell)) * 0.07;
  vec3 digitised = photo * 0.12 + glowInk * ink * (0.9 + 0.3 * u_done) + u_a * grid;
  vec3 c = mix(waiting, digitised, read);

  // The light itself, with a warm trail behind it.
  float beam = exp(-abs(d) * 110.0) * (1.0 - u_done);
  c += (u_a * 1.3 + u_b * 0.5) * beam;
  c += u_a * 0.12 * exp(-max(d, 0.0) * 10.0) * step(0.0, d) * (1.0 - u_done);

  // Vignette and film grain.
  c *= mix(0.6, 1.0, smoothstep(1.25, 0.35, length(v_uv - 0.5)));
  c += (hash(gl_FragCoord.xy + fract(u_time) * 100.0) - 0.5) * 0.035;
  gl_FragColor = vec4(c, 1.0);
}`;

export function ScanCanvas({ image, done }: { image: string | null; done: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const doneRef = useRef(0);
  const target = useRef(done ? 1 : 0);
  const reduce = useReducedMotion();
  const [failed, setFailed] = useState(false);
  target.current = done ? 1 : 0;

  useEffect(() => {
    if (!canvas.current || !image) return;
    const img = new Image();
    let loop: ReturnType<typeof startShader> = null;
    img.onload = () => {
      loop = startShader(canvas.current!, SCAN_FRAGMENT, {
        scale: 0.8, still: !!reduce,
        init: (l) => {
          l.setTexture(img, img.naturalWidth, img.naturalHeight);
          l.setUniform("u_a", ...rgb("#ff6a3d"));
          l.setUniform("u_b", ...rgb("#ffb347"));
        },
        onFrame: (_t, l) => {
          doneRef.current += (target.current - doneRef.current) * 0.08; // ease into the finished state
          l.setUniform("u_done", doneRef.current);
        },
      });
      if (!loop) setFailed(true);
    };
    img.src = image;
    return () => loop?.destroy();
  }, [image, reduce]);

  if (!image) return <AmbientGlow className="still" />; // a typed bill: the warm light while it reads
  if (failed) return <><img className="still" src={image} alt="" /><div className="beam" aria-hidden /></>;
  return <canvas ref={canvas} className="still" aria-hidden />;
}
