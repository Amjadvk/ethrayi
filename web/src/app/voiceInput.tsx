// The microphone, shared app-wide, so a tap anywhere (Home's "Say orders", the order screens) can
// start listening inside that tap, which is the only way iPhone allows it. Keys that can hear audio
// record; Claude keys use the phone's dictation (dictation.ts).

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useDictation, type Dictation } from "./dictation";
import { useRecorder, type Recorder } from "./recorder";
import { useStore } from "./store";

interface VoiceInput { recorder: Recorder; dictation: Dictation; /** Must run inside a tap. */ start(): void }

const VoiceContext = createContext<VoiceInput | null>(null);

export function VoiceProvider({ children }: { children: ReactNode }) {
  const store = useStore();
  const recorder = useRecorder();
  const dictation = useDictation();
  const dictating = store.me.voice === "dictation";
  const value = useMemo<VoiceInput>(() => ({
    recorder, dictation,
    start() { if (dictating) dictation.start(); else void recorder.start(); },
  }), [recorder, dictation, dictating]);
  return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>;
}

export function useVoiceInput(): VoiceInput {
  const voice = useContext(VoiceContext);
  if (!voice) throw new Error("useVoiceInput outside VoiceProvider");
  return voice;
}
