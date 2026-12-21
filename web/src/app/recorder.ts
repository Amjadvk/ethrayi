// Records the microphone to a data URL, with a live 0–1 input level for the visual. Ported from
// Amjad's Oyal app (src/lib/recorder.ts). iOS Safari records audio/mp4; others webm/opus.
// `start()` must run inside the tap that asks for it: iOS only starts audio from a user gesture.

import { useCallback, useEffect, useRef, useState } from "react";
import { setMicInUse } from "./sound";

const MAX_MS = 3 * 60 * 1000;

function pickMime(): string {
  const options = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
  return options.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(m)) ?? "";
}

/** The recording as 16 kHz mono WAV, which every reader accepts (Gemini, OpenRouter, OpenAI and
 *  Whisper alike), whatever the phone recorded in. Null if this browser can't decode it. */
async function toWav(blob: Blob): Promise<string | null> {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const decoder = new AC();
    const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
    void decoder.close().catch(() => {});
    const rate = 16_000;
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const pcm = (await offline.startRendering()).getChannelData(0);
    const bytes = new Uint8Array(44 + pcm.length * 2);
    const view = new DataView(bytes.buffer);
    const text = (at: number, value: string) => { for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i); };
    text(0, "RIFF"); view.setUint32(4, 36 + pcm.length * 2, true); text(8, "WAVE");
    text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, "data"); view.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i]!)) * 0x7fff, true);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:audio/wav;base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}

/** iOS labels recordings like "audio/mp4; codecs=mp4a.40.2" (with a space), or not at all. The
 *  server only needs the audio, so the label is cut down to its plain type. */
const blobToDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => {
    const result = String(reader.result);
    const type = (blob.type.split(";")[0] ?? "").trim() || "audio/mp4";
    resolve(`data:${type};base64,${result.slice(result.indexOf(",") + 1)}`);
  };
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

export type RecorderState = "idle" | "recording" | "denied" | "failed" | "unsupported";

/** How long the microphone stays open after a recording, so "Say more" and the next screen reuse it.
 *  iPhone Home Screen apps often fail (or record silence) when asked for the microphone again soon
 *  after letting it go, which made voice work once and then not until the app was reopened. */
const KEEP_MS = 45_000;
const live = (s: MediaStream | null): s is MediaStream =>
  !!s && s.getAudioTracks().some((t) => t.readyState === "live" && !t.muted);

export function useRecorder() {
  const [state, setState] = useState<RecorderState>(() =>
    typeof navigator !== "undefined" && "mediaDevices" in navigator && typeof MediaRecorder !== "undefined" ? "idle" : "unsupported");
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [failure, setFailure] = useState<string | null>(null); // why the last start failed, for the message
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const frame = useRef<number | undefined>(undefined);
  const context = useRef<AudioContext | null>(null);
  const started = useRef(0);
  const resolveStop = useRef<((value: string | null) => void) | null>(null);
  const release = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mic = useRef<"new" | "reused">("new");
  /** What the last recording looked like, shown when it comes back empty, so a phone test says why. */
  const info = useRef("");

  const releaseMic = useCallback(() => {
    clearTimeout(release.current);
    const had = !!stream.current;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (had) setMicInUse(false);
  }, []);

  /** Ends a recording's metering; the microphone itself is let go a little later (KEEP_MS). */
  const cleanup = useCallback(() => {
    delete document.body.dataset.recording;
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    void context.current?.close().catch(() => {});
    context.current = null;
    setLevel(0);
    clearTimeout(release.current);
    release.current = setTimeout(releaseMic, KEEP_MS);
  }, [releaseMic]);

  useEffect(() => {
    const hidden = () => { if (document.hidden && recorder.current?.state !== "recording") releaseMic(); };
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); cleanup(); releaseMic(); };
  }, [cleanup, releaseMic]);

  /** The open microphone if it still works, else a fresh one; one retry, since a just-released
   *  microphone can refuse for a moment. */
  const getMic = useCallback(async () => {
    clearTimeout(release.current);
    if (live(stream.current)) { mic.current = "reused"; return stream.current; }
    releaseMic();
    setMicInUse(true); // a recording session, before asking: an "ambient" one can't record
    mic.current = "new";
    const ask = () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    try { return await ask(); }
    catch (error) {
      if ((error as Error).name === "NotAllowedError") throw error;
      await new Promise((r) => setTimeout(r, 350));
      return await ask();
    }
  }, [releaseMic]);

  const start = useCallback(async () => {
    if (!("mediaDevices" in navigator) || typeof MediaRecorder === "undefined") { setState("unsupported"); return false; }
    setMicInUse(true); // first, in the tap: the level meter below is created under it
    // Created in the tap, before any await, so iOS lets it run.
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    let ac: AudioContext | null = null;
    try { ac = AC ? new AC() : null; } catch { /* the level meter is optional */ }
    const old = recorder.current;
    if (old?.state === "recording") { old.ondataavailable = null; old.onstop = null; old.stop(); }
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    void context.current?.close().catch(() => {});
    context.current = null;
    resolveStop.current = null;
    setState("idle"); setFailure(null); // a past failure mustn't greet this tap
    try {
      const s = await getMic();
      stream.current = s;
      const mime = pickMime();
      const r = new MediaRecorder(s, mime ? { mimeType: mime, audioBitsPerSecond: 64_000 } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      r.onstop = async () => {
        const blob = new Blob(chunks.current, { type: r.mimeType || mime || "audio/mp4" });
        const track = s.getAudioTracks()[0];
        info.current = (`${Math.round(blob.size / 1024)} KB, ${mic.current} mic, ${track?.readyState ?? "no track"}${track?.muted ? ", muted" : ""}`);
        cleanup();
        setState("idle");
        const resolve = resolveStop.current;
        resolveStop.current = null;
        resolve?.(blob.size > 1500 ? (await toWav(blob)) ?? await blobToDataUrl(blob) : null);
      };
      r.start(250);
      recorder.current = r;
      started.current = Date.now();
      setElapsed(0);
      setState("recording");
      document.body.dataset.recording = "1";

      if (ac) {
        context.current = ac;
        void ac.resume().catch(() => {});
        const analyser = ac.createAnalyser();
        analyser.fftSize = 512;
        ac.createMediaStreamSource(s).connect(analyser);
        const buffer = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(buffer);
          let sum = 0;
          for (const v of buffer) sum += ((v - 128) / 128) ** 2;
          setLevel(Math.min(1, Math.sqrt(sum / buffer.length) * 4));
          const ms = Date.now() - started.current;
          setElapsed(ms);
          if (ms >= MAX_MS && r.state === "recording") r.stop();
          frame.current = requestAnimationFrame(tick);
        };
        tick();
      }
      return true;
    } catch (error) {
      void ac?.close().catch(() => {});
      releaseMic();
      setMicInUse(false);
      setLevel(0);
      // Not "unsupported": that stuck until the app was reopened. The next tap tries again.
      setFailure((error as Error).name || "Error");
      setState((error as Error).name === "NotAllowedError" ? "denied" : "failed");
      return false;
    }
  }, [cleanup, getMic, releaseMic]);

  /** Stops and hands back the recording (null when nothing useful was captured). */
  const stop = useCallback(() => new Promise<string | null>((resolve) => {
    if (!recorder.current || recorder.current.state !== "recording") return resolve(null);
    resolveStop.current = resolve;
    recorder.current.stop();
  }), []);

  const cancel = useCallback(() => {
    resolveStop.current = null;
    const r = recorder.current;
    if (r?.state === "recording") {
      r.onstop = () => { cleanup(); setState("idle"); };
      r.stop();
    } else cleanup();
  }, [cleanup]);

  /** Read after stop(): size, new or reused mic, track state. */
  const lastInfo = useCallback(() => info.current, []);

  return { state, level, elapsed, failure, lastInfo, start, stop, cancel };
}

export type Recorder = ReturnType<typeof useRecorder>;
