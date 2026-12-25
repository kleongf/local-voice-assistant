import type { AppStatus, Chat, Message } from "@shared/types";
import { describe, expect, test } from "vitest";
import { type Mood, moodFor } from "../../src/renderer/src/avatar/mood";
import { approach, poseFor, type Scene } from "../../src/renderer/src/avatar/pose";

const READY: AppStatus = {
  setup: { state: "done" },
  chat: { state: "ready" },
  speech: { state: "ready" },
};
const answer = (changes: Partial<Message>) =>
  ({ role: "assistant", content: "", status: "done", ...changes }) as Message;

describe("mood", () => {
  const calm = { status: READY, chats: [], messages: [], voice: "idle" as const };
  const cases: [string, Partial<Parameters<typeof moodFor>[0]>, Mood][] = [
    ["nothing going on", {}, "idle"],
    ["the model loading", { status: { ...READY, chat: { state: "starting" } } }, "loading"],
    ["a recording", { voice: "recording" }, "listening"],
    ["a transcription", { voice: "transcribing" }, "thinking"],
    ["a question being read", { messages: [answer({ status: "waiting" })] }, "thinking"],
    ["reasoning", { messages: [answer({ status: "streaming", thinking: "Hm" })] }, "thinking"],
    ["words", { messages: [answer({ status: "streaming", content: "Yes" })] }, "answering"],
    [
      "a file being written",
      { messages: [answer({ status: "streaming", content: "Sure.", writing: 40 })] },
      "thinking",
    ],
    ["an answer in another chat", { chats: [{ busy: true } as Chat] }, "thinking"],
    ["a failed answer", { messages: [answer({ status: "error" })] }, "sorry"],
    ["a finished answer", { messages: [answer({ content: "Yes" })] }, "idle"],
    [
      "a recording during an answer",
      { voice: "recording", messages: [answer({ status: "streaming", content: "Yes" })] },
      "listening",
    ],
  ];
  test.each(cases)("%s", (_name, situation, mood) => {
    expect(moodFor({ ...calm, ...situation })).toBe(mood);
  });
});

describe("pose", () => {
  const scene: Scene = {
    mood: "idle",
    time: 1,
    pointer: { x: 0, y: 0 },
    level: 0,
    asleep: false,
    moving: true,
    reaction: null,
  };

  test("the head follows the pointer", () => {
    expect(poseFor({ ...scene, pointer: { x: 1, y: 0 } }).headTurn).toBeGreaterThan(0);
    expect(poseFor({ ...scene, pointer: { x: -1, y: 0 } }).headTurn).toBeLessThan(0);
  });

  test("with less motion, time and the pointer change nothing", () => {
    for (const mood of ["idle", "loading", "listening", "thinking", "answering"] as const) {
      const still = { ...scene, mood, moving: false };
      const later = { ...still, time: 7.3, pointer: { x: 1, y: 1 } };
      expect(poseFor(later)).toEqual(poseFor(still));
    }
  });

  test("movement does not depend on the frame rate", () => {
    const target = poseFor({ ...scene, mood: "listening" });
    const [slow, fast] = [poseFor(scene), poseFor(scene)];
    for (let i = 0; i < 3; i++) approach(slow, target, 0.1);
    for (let i = 0; i < 30; i++) approach(fast, target, 0.01);
    expect(fast.rightArm).toBeCloseTo(slow.rightArm, 6);
  });
});
