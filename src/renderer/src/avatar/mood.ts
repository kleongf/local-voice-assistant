import type { AppStatus, Chat, Message } from "@shared/types";

export type Mood = "loading" | "idle" | "listening" | "thinking" | "answering" | "sorry";

/** What screen readers hear about the avatar. */
export const MOOD_WORDS: Record<Mood, string> = {
  loading: "waking up",
  idle: "ready",
  listening: "listening",
  thinking: "thinking",
  answering: "answering",
  sorry: "sorry, something went wrong",
};

interface Situation {
  status: AppStatus;
  chats: Chat[];
  /** Of the open chat. */
  messages: Message[];
  voice: "idle" | "opening" | "recording" | "transcribing";
}

export function moodFor({ status, chats, messages, voice }: Situation): Mood {
  if (voice === "opening" || voice === "recording") return "listening";
  if (voice === "transcribing") return "thinking";
  const last = messages.at(-1);
  if (last?.status === "waiting") return "thinking";
  if (last?.status === "streaming") {
    // Reading, reasoning, and writing a file all come without new text.
    return last.content && last.writing === undefined ? "answering" : "thinking";
  }
  // An answer in a chat that is not open.
  if (chats.some((chat) => chat.busy)) return "thinking";
  if (last?.status === "error" || status.chat.state === "error") return "sorry";
  return status.chat.state === "starting" ? "loading" : "idle";
}
