// A tiny WebGL helper for full-screen fragment shaders: one triangle, one program, a render loop
// that pauses when the canvas is off screen or the app is in the background. Raw WebGL rather than
// three.js: each effect is a single shader, so a 3D library would only add weight.

export interface ShaderLoop {
  setUniform(name: string, ...values: number[]): void;
  setTexture(image: TexImageSource, width: number, height: number): void;
  destroy(): void;
}

const VERTEX = `attribute vec2 a_pos; varying vec2 v_uv;
void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }`;

/** Starts a shader on a canvas. `scale` renders below screen resolution (the effects are soft, so
 *  this is invisible and saves a lot of battery); `fps` caps the frame rate. Returns null when
 *  WebGL isn't available, so callers can show a still fallback. */
export function startShader(canvas: HTMLCanvasElement, fragment: string, opts: {
  scale?: number; fps?: number; still?: boolean;
  /** Runs once before the first frame: set colours and textures here so nothing flashes. */
  init?: (loop: ShaderLoop) => void;
  onFrame?: (time: number, loop: ShaderLoop) => void;
} = {}): ShaderLoop | null {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: "low-power" });
  if (!gl) return null;

  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { console.warn(gl.getShaderInfoLog(shader)); return null; }
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, VERTEX), fs = compile(gl.FRAGMENT_SHADER, fragment);
  if (!vs || !fs) return null;
  const program = gl.createProgram()!;
  gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(program)); return null; }
  gl.useProgram(program);

  // One triangle that covers the screen.
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(program, "a_pos");
  gl.enableVertexAttribArray(pos);
  gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

  const locations = new Map<string, WebGLUniformLocation | null>();
  const loc = (name: string) => { if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name)); return locations.get(name)!; };
  let texture: WebGLTexture | null = null;

  const loop: ShaderLoop = {
    setUniform(name, ...v) {
      const l = loc(name); if (!l) return;
      if (v.length === 1) gl.uniform1f(l, v[0]!); else if (v.length === 2) gl.uniform2f(l, v[0]!, v[1]!);
      else if (v.length === 3) gl.uniform3f(l, v[0]!, v[1]!, v[2]!); else gl.uniform4f(l, v[0]!, v[1]!, v[2]!, v[3]!);
    },
    setTexture(image, width, height) {
      texture = texture ?? gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      // Photos aren't power-of-two sized: clamp and no mipmaps, which WebGL 1 requires.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.uniform1i(loc("u_tex"), 0);
      loop.setUniform("u_texRes", width, height);
    },
    destroy() { stopped = true; cancelAnimationFrame(raf); observer.disconnect(); resize.disconnect(); document.removeEventListener("visibilitychange", wake); },
  };

  const scale = opts.scale ?? 0.75;
  const fit = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * scale;
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    loop.setUniform("u_res", w, h);
  };
  const resize = new ResizeObserver(fit);
  resize.observe(canvas);
  fit();

  let raf = 0, stopped = false, visible = true, last = 0;
  const started = performance.now();
  const frameMs = 1000 / (opts.fps ?? 60);
  const draw = (now: number) => {
    if (stopped) return;
    if (!visible || document.visibilityState !== "visible") return; // resumes via observer / wake
    raf = requestAnimationFrame(draw);
    if (now - last < frameMs - 1) return;
    last = now;
    const t = (now - started) / 1000;
    loop.setUniform("u_time", t);
    opts.onFrame?.(t, loop);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const kick = () => { if (!stopped && visible && document.visibilityState === "visible") { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); } };
  const wake = () => kick();
  const observer = new IntersectionObserver(([entry]) => { visible = !!entry?.isIntersecting; kick(); });
  observer.observe(canvas);
  document.addEventListener("visibilitychange", wake);

  opts.init?.(loop);
  if (opts.still) {
    // Reduced motion: one frame, no loop.
    requestAnimationFrame((now) => { loop.setUniform("u_time", 6); opts.onFrame?.(6, loop); gl.drawArrays(gl.TRIANGLES, 0, 3); stopped = true; void now; });
  } else kick();
  return loop;
}

/** "#ff6a3d" → [1, 0.416, 0.239] */
export function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
