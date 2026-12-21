// Voice orders for keys that can't listen to audio (Claude): the phone's own speech recognition
// turns speech into text on the device, and the text goes to the user's reader. Safari's dictation
// can stop after a pause, so it restarts itself until the user taps Done.

import { useCallback, useRef, useState } from "react";
import { setMicInUse } from "./sound";

interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type RecognitionClass = new () => Recognition;

const Recognizer = (): RecognitionClass | null =>
  (window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass }).SpeechRecognition
  ?? (window as unknown as { webkitSpeechRecognition?: RecognitionClass }).webkitSpeechRecognition ?? null;

export function useDictation() {
  const supported = typeof window !== "undefined" && !!Recognizer();
  const [state, setState] = useState<"idle" | "listening" | "denied">("idle");
  const [text, setText] = useState("");
  const recognition = useRef<Recognition | null>(null);
  const finals = useRef("");
  const wanted = useRef(false);
  const resolveStop = useRef<((text: string) => void) | null>(null);

  const begin = useCallback(() => {
    const R = Recognizer();
    if (!R) return;
    const r = new R();
    r.lang = navigator.language || "en-IN";
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i]!;
        if (result.isFinal) finals.current += `${result[0]!.transcript} `;
        else interim += result[0]!.transcript;
      }
      setText(`${finals.current}${interim}`.trim());
    };
    r.onerror = (e) => { if (e.error === "not-allowed" || e.error === "service-not-allowed") { wanted.current = false; setState("denied"); } };
    r.onend = () => {
      if (wanted.current) { try { r.start(); return; } catch { /* fall through */ } }
      recognition.current = null;
      setMicInUse(false);
      setState((s) => (s === "denied" ? s : "idle"));
      const resolve = resolveStop.current;
      resolveStop.current = null;
      resolve?.(finals.current.trim());
    };
    recognition.current = r;
    r.start();
  }, []);

  /** Must run inside the tap. */
  const start = useCallback(() => {
    const old = recognition.current;
    if (old) { old.onend = null; old.onresult = null; try { old.abort(); } catch { /* already over */ } recognition.current = null; }
    finals.current = ""; setText("");
    wanted.current = true;
    setMicInUse(true);
    setState("listening");
    try { begin(); } catch { wanted.current = false; setMicInUse(false); setState("idle"); }
  }, [begin]);

  /** Stops and hands back everything heard. */
  const stop = useCallback(() => new Promise<string>((resolve) => {
    wanted.current = false;
    if (!recognition.current) return resolve(text || finals.current.trim());
    resolveStop.current = (heard) => resolve(heard || text);
    recognition.current.stop();
  }), [text]);

  const cancel = useCallback(() => { wanted.current = false; resolveStop.current = null; recognition.current?.abort(); setState("idle"); }, []);

  return { supported, state, text, start, stop, cancel };
}

export type Dictation = ReturnType<typeof useDictation>;
