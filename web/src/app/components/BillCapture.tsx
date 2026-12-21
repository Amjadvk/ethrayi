// Camera → reading → bill. Tapping Scan lands straight on the live camera. Once a photo is taken
// (or picked), the camera stops and the photo itself stays on screen while a scan beam sweeps over
// it and the steps tick through — so the wait shows the bill being read, not a frozen viewfinder.

import { motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BillSession } from "../../shared/model";
import type { ScanReply } from "../../shared/scan";
import type { ScanRequestBody } from "../../shared/types";
import { api, ApiError } from "../api";
import { frameDataUrl, photoDataUrl } from "../image";
import { canWaitOut, usePending } from "../pending";
import { ScanCanvas } from "../gl/ScanCanvas";
import { Alert, Icon, NavButton, noAutocorrect, Sheet } from "./ui";

export type CaptureSource = { mode: "camera" } | { mode: "image"; image: string } | { mode: "text"; text: string };

const STEPS = ["Finding the dishes", "Reading quantities and prices", "Checking taxes and the total"];

export function BillCapture({ source, orders, session, onScanned, onClose, onSavedForLater }: {
  source: CaptureSource;
  orders: ScanRequestBody["orders"];
  /** The split this bill belongs to: kept with the photo if it has to wait to be read. */
  session: BillSession;
  onScanned: (reply: ScanReply, rawText: string) => void;
  onClose: () => void;
  /** The bill was saved to be read later; the caller leaves the scanner (the split now lives in the queue). */
  onSavedForLater: () => void;
}) {
  const pending = usePending();
  const [saved, setSaved] = useState<{ id: string; offline: boolean; body: { imageDataUrl?: string; text?: string } } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const inFlight = useRef<AbortController | null>(null);
  const [access, setAccess] = useState<"unknown" | "granted" | "denied">("unknown");
  const [ready, setReady] = useState(false);
  const [torch, setTorch] = useState<boolean | null>(null); // null = this camera has no torch
  const [still, setStill] = useState<string | null>(source.mode === "image" ? source.image : null);
  const [reading, setReading] = useState(false);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [typing, setTyping] = useState(false);
  const liveCamera = source.mode === "camera";
  const steps = orders.length ? [...STEPS, "Matching dishes to people"] : STEPS;

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const startCamera = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) { setAccess("denied"); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
      streamRef.current = stream;
      setAccess("granted");
      const caps = (stream.getVideoTracks()[0]?.getCapabilities?.() ?? {}) as { torch?: boolean };
      setTorch(caps.torch ? false : null);
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play().catch(() => {}); }
    } catch {
      setAccess("denied");
    }
  }, []);

  /** Keeps the bill on this phone to be read later, instead of losing it to a bad connection. */
  const saveForLater = useCallback(async (body: { imageDataUrl?: string; text?: string }, offline: boolean, reason?: string) => {
    stopCamera();
    const id = await pending.save({ session, source: body, orders }, reason);
    setReading(false);
    setSaved({ id, offline, body });
  }, [orders, pending, session, stopCamera]);

  const read = useCallback(async (body: { imageDataUrl?: string; text?: string }, savedId?: string) => {
    if (navigator.onLine === false) { if (!savedId) await saveForLater(body, true); return; }
    setReading(true); setFinished(false); setError(null); setSaved(null);
    const controller = new AbortController();
    inFlight.current = controller;
    // A little longer than the server's own limit, so its clearer message normally wins.
    const timer = setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), 90_000);
    try {
      const reply = await api<ScanReply>("/api/scan", { body: { ...body, orders }, signal: controller.signal });
      setFinished(true);
      if (savedId) await pending.remove(savedId); // it was waiting; it's read now
      await new Promise((r) => setTimeout(r, 450)); // let the last step tick before moving on
      stopCamera();
      onScanned(reply, body.text ?? "");
    } catch (e) {
      if ((e as ApiError).code === "cancelled") { setReading(false); return; }
      if (canWaitOut(e)) {
        // No signal, a timeout, or every reader down: keep it and read it later.
        if (savedId) { setReading(false); setSaved({ id: savedId, offline: !(navigator.onLine as boolean), body }); }
        else await saveForLater(body, (e as ApiError).code === "offline", (e as Error).message);
        return;
      }
      setReading(false);
      setError(e as Error);
    } finally {
      clearTimeout(timer);
      inFlight.current = null;
    }
  }, [orders, onScanned, stopCamera, pending, saveForLater]);

  // A photo or typed bill is read exactly once, even when React runs this effect twice (dev mode).
  const startedRead = useRef(false);
  useEffect(() => {
    if (source.mode !== "camera") {
      if (startedRead.current) return;
      startedRead.current = true;
      void read(source.mode === "image" ? { imageDataUrl: source.image } : { text: source.text });
      return;
    }
    void startCamera();
    return () => stopCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const capture = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) { setError(new Error("The photo couldn't be taken. Try again.")); return; }
    const image = frameDataUrl(video);
    setStill(image);
    stopCamera(); // the photo is what matters now; the live feed would only look frozen
    void read({ imageDataUrl: image });
  };

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      const image = await photoDataUrl(file);
      setStill(image);
      stopCamera();
      await read({ imageDataUrl: image });
    } catch { setError(new Error("That photo could not be opened.")); }
  };

  const close = () => { inFlight.current?.abort(); stopCamera(); onClose(); };

  /** After a failed or cancelled read, go back to the live camera (or leave, if we came from a photo). */
  const retry = () => {
    setError(null); setStill(null); setReading(false);
    if (liveCamera) void startCamera(); else onClose();
  };
  const cancelRead = () => { inFlight.current?.abort(); retry(); };

  return (
    <div className="camera" role="dialog" aria-modal="true" aria-label="Scan bill">
      <input ref={libraryRef} type="file" accept="image/*" hidden onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ""; }} />

      {liveCamera && !still && <video ref={videoRef} playsInline muted onLoadedMetadata={() => setReady(true)} />}

      {liveCamera && !still && access === "granted" && (
        <div className="controls">
          <div className="top">
            <button type="button" className="glass-btn" aria-label="Close" onClick={close}><Icon name="x" weight="bold" /></button>
            <div className="stack">
              {torch !== null && (
                <button type="button" className={`glass-btn${torch ? " on" : ""}`} aria-label="Torch" aria-pressed={torch}
                  onClick={async () => {
                    const track = streamRef.current?.getVideoTracks()[0];
                    try { await track?.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }); setTorch(!torch); } catch { setTorch(null); }
                  }}>
                  <Icon name={torch ? "torch" : "torchOff"} weight={torch ? "fill" : "regular"} />
                </button>
              )}
              <button type="button" className="glass-btn" aria-label="Choose from photos" onClick={() => libraryRef.current?.click()}><Icon name="photos" /></button>
            </div>
          </div>
          <div className="frame" aria-hidden><i /><i /><i /><i /></div>
          <div className="bottom">
            <div className="hint">Fit the whole bill, down to the total</div>
            <button type="button" className="shutter" aria-label="Take photo" disabled={!ready} onClick={capture}>
              <span><Icon name="camera" weight="fill" /></span>
            </button>
            <button type="button" className="pill-glass" onClick={() => setTyping(true)}><Icon name="text" />Type it in instead</button>
          </div>
        </div>
      )}

      {liveCamera && !still && access === "unknown" && <div className="centered"><div className="spinner" /></div>}

      {liveCamera && !still && access === "denied" && (
        <div className="centered">
          <span className="glass-btn big"><Icon name="camera" size={30} /></span>
          <strong>Camera access is off</strong>
          <p>Allow the camera for this site in your browser settings, or choose a photo of the bill instead.</p>
          <button type="button" className="btn primary lg block" onClick={() => libraryRef.current?.click()}><Icon name="photos" />Choose a Photo</button>
          <button type="button" className="link" onClick={() => setTyping(true)}>Type it in instead</button>
          <button type="button" className="link dim" onClick={close}>Cancel</button>
        </div>
      )}

      {saved && (
        <SavedView image={saved.body.imageDataUrl ?? null} offline={saved.offline}
          onRetry={() => void read(saved.body, saved.id)} onDone={() => { stopCamera(); onSavedForLater(); }} />
      )}

      {!saved && (reading || source.mode === "text") && (
        <ReadingView image={still} steps={steps} finished={finished} onCancel={reading ? cancelRead : close} />
      )}

      <ManualEntrySheet open={typing} initialText="" onCancel={() => setTyping(false)}
        onDone={(text) => { setTyping(false); stopCamera(); void read({ text }); }} />

      <Alert open={!!error} title="Couldn't read the bill" message={error?.message}
        actions={[{ label: "Try Again", role: "cancel", onClick: retry }]} />
    </div>
  );
}

/** The photo, frozen, with a scan beam and a checklist that ticks through the read. */
function ReadingView({ image, steps, finished, onCancel }: { image: string | null; steps: string[]; finished: boolean; onCancel: () => void }) {
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    if (finished) { setCurrent(steps.length); return; }
    // The model doesn't report progress, so the steps pace themselves and hold on the last one.
    const timer = setInterval(() => setCurrent((c) => Math.min(c + 1, steps.length - 1)), 2300);
    return () => clearInterval(timer);
  }, [finished, steps.length]);

  return (
    <div className="camera reading" aria-live="polite">
      <ScanCanvas image={image} done={finished} />
      <div className="veil" />
      <div className="controls fixed">
        <div className="top">
          <button type="button" className="glass-btn" aria-label="Cancel reading" onClick={onCancel}><Icon name="x" weight="bold" /></button>
        </div>
      </div>
      <div className="status">
        <strong>{finished ? "All read" : "Reading the bill"}</strong>
        <div className="steps">
          {steps.map((label, i) => {
            const state = i < current ? "done" : i === current ? "now" : "";
            return (
              <motion.div key={label} className={`step ${state}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.08 }}>
                <span className="dot">{state === "done" && <Icon name="check" weight="bold" />}</span>{label}
              </motion.div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** The bill couldn't be read right now, so it's kept on the phone. Calm, not an error. */
function SavedView({ image, offline, onRetry, onDone }: { image: string | null; offline: boolean; onRetry: () => void; onDone: () => void }) {
  return (
    <div className="camera reading" role="status" aria-live="polite">
      {image ? <img className="still" src={image} alt="" /> : <div className="still blank" />}
      <div className="veil" />
      <motion.div className="saved-panel" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 380, damping: 32 }}>
        <span className="saved-icon"><Icon name={offline ? "cloudOff" : "clock"} weight="bold" /></span>
        <strong>Saved for later</strong>
        <p>{offline
          ? "You're offline. Your bill is saved on this phone and will be read as soon as you're back online. It'll be waiting on Home."
          : "The bill readers aren't answering right now. Your bill is saved on this phone and Ethrayi will keep trying. It'll be waiting on Home."}</p>
        <button type="button" className="btn primary lg block" onClick={onDone}>Done</button>
        <button type="button" className="btn glass block" onClick={onRetry}>
          <Icon name="refresh" />Try again now
        </button>
      </motion.div>
    </div>
  );
}

/** Type or paste the bill when a photo won't do. */
export function ManualEntrySheet({ open, initialText, onCancel, onDone }: { open: boolean; initialText: string; onCancel: () => void; onDone: (text: string) => void }) {
  const [text, setText] = useState(initialText);
  useEffect(() => { if (open) setText(initialText); }, [open, initialText]);
  return (
    <Sheet open={open} title="Type the Bill" onDismiss={onCancel}
      left={<NavButton onClick={onCancel}>Cancel</NavButton>}
      right={<NavButton bold disabled={!text.trim()} onClick={() => onDone(text)}>Read</NavButton>}>
      <textarea className="field" autoFocus value={text} onChange={(e) => setText(e.target.value)} {...noAutocorrect} autoCapitalize="off"
        aria-label="Bill text"
        placeholder={"Paragon Restaurant\nChicken Biryani   2   520.00\nFresh Lime Soda   1    90.00\nCGST 2.5%               15.25\nSGST 2.5%               15.25\nTotal                  640.50"} />
      <p className="group-note">One line per dish with its quantity and amount, then taxes, charges and the total.</p>
    </Sheet>
  );
}

/** A hidden photo-library input, opened straight from a button tap (browsers require the gesture). */
export function usePhotoPicker(onPicked: (image: string) => void, onError: (message: string) => void) {
  const ref = useRef<HTMLInputElement>(null);
  const input = (
    <input ref={ref} type="file" accept="image/*" hidden onChange={async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try { onPicked(await photoDataUrl(file)); } catch { onError("That photo could not be opened."); }
    }} />
  );
  return { input, open: () => ref.current?.click() };
}

