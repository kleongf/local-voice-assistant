import { MAX_RECORDING_SECONDS } from "@shared/types";
import clsx from "clsx";
import { LoaderCircle, Mic } from "lucide-react";
import { useEffect, useState } from "react";
import { keysFor } from "@shared/settings";
import { describeKeys, showKeys } from "../keys";
import { useSettings } from "../settings";
import { useStore } from "../store";
import { interrupt, press, release, useVoice } from "../voice";

/*
 * The look comes from the dictation button in Beautiful UI's PromptBar
 * (https://beautifului.dev, MIT License). Its bars follow the real sound here.
 */
export default function MicButton() {
  const phase = useVoice((state) => state.phase);
  const ready = useStore((state) => state.status.speech.state === "ready");
  const keys = useSettings((settings) => keysFor(settings, "microphone"));
  const recording = phase === "recording";
  const label = recording ? "Stop recording" : "Record your voice";
  const isPressKey = (key: string) => key === " " || key === "Enter";

  return (
    <button
      type="button"
      aria-pressed={recording}
      aria-keyshortcuts={describeKeys(keys)}
      title={
        ready
          ? `${label} (${showKeys(keys)}). Click it, or hold it while you speak.`
          : "The speech model is still loading."
      }
      disabled={!ready || phase === "transcribing"}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // Tells us about the release even if the pointer has moved away.
        event.currentTarget.setPointerCapture(event.pointerId);
        press(event.timeStamp);
      }}
      onPointerUp={(event) => release(event.timeStamp)}
      onPointerCancel={interrupt}
      onKeyDown={(event) => {
        if (!isPressKey(event.key)) return;
        event.preventDefault();
        if (!event.repeat) press(event.timeStamp);
      }}
      onKeyUp={(event) => {
        if (!isPressKey(event.key)) return;
        event.preventDefault();
        release(event.timeStamp);
      }}
      className={clsx(
        "flex h-7 min-w-7 shrink-0 items-center justify-center rounded-[8px] transition-[background-color,color,scale] duration-150 active:scale-[0.94] disabled:opacity-60",
        recording
          ? "gap-1.5 bg-accent-tint px-2 text-accent-ink"
          : "text-accent-ink hover:bg-accent-tint",
      )}
    >
      <span className="sr-only">{label}</span>
      {phase === "opening" || phase === "transcribing" ? (
        <LoaderCircle size={15} className="animate-spin" />
      ) : recording ? (
        <>
          <LevelBars />
          <Timer />
        </>
      ) : (
        <Mic size={15} />
      )}
    </button>
  );
}

function LevelBars() {
  const level = useVoice((state) => state.level);
  return (
    <span aria-hidden className="flex h-3.5 items-center gap-[2.5px]">
      {[0.7, 1, 0.55].map((share) => (
        <span
          key={share}
          className="w-[2.5px] rounded-full bg-current transition-[height] duration-100"
          style={{ height: `${Math.min(100, 20 + level * share * 100)}%` }}
        />
      ))}
    </span>
  );
}

function Timer() {
  const startedAt = useVoice((state) => state.startedAt);
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.min(
    MAX_RECORDING_SECONDS,
    Math.max(0, Math.floor((now - startedAt) / 1000)),
  );
  return (
    <span className="text-[12px] font-medium tabular-nums">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}
