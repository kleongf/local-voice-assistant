import type { Mood } from "./mood";

/** Where every part of a character is. Angles are in radians. */
export interface Pose {
  /** Height above the resting place. */
  lift: number;
  /** Negative is flat and wide, positive is tall and thin. */
  stretch: number;
  /** Around the vertical axis. */
  spin: number;
  leanForward: number;
  leanSideways: number;
  headDown: number;
  headTurn: number;
  headTilt: number;
  /** 0 hangs down, and 1 points straight up. */
  leftArm: number;
  rightArm: number;
  /** 0 is closed. */
  eyes: number;
  lookX: number;
  lookY: number;
  /** Over 0.5, the eyes are smiling arcs. */
  joy: number;
  /** -1 is a frown, and 1 is a smile. */
  smile: number;
  /** How far the mouth is open. */
  mouth: number;
  /** The light or ears that show attention. */
  glow: number;
  /** The three dots of a thought. */
  dots: number;
}

const REST: Pose = {
  lift: 0,
  stretch: 0,
  spin: 0,
  leanForward: 0,
  leanSideways: 0,
  headDown: 0,
  headTurn: 0,
  headTilt: 0,
  leftArm: 0.08,
  rightArm: 0.08,
  eyes: 1,
  lookX: 0,
  lookY: 0,
  joy: 0,
  smile: 0.7,
  mouth: 0,
  glow: 0.35,
  dots: 0,
};

export type Reaction = "wave" | "hop" | "twirl" | "giggle" | "cheer";

/** One after another, for each click. */
export const CLICK_REACTIONS: readonly Reaction[] = ["wave", "hop", "twirl", "giggle"];

export const REACTION_SECONDS: Record<Reaction, number> = {
  wave: 1.8,
  hop: 0.9,
  twirl: 1.1,
  giggle: 1.3,
  cheer: 1.4,
};

export interface Scene {
  mood: Mood;
  /** In seconds. */
  time: number;
  /** Where the pointer is from the avatar: -1 to 1, right and up are positive. */
  pointer: { x: number; y: number };
  /** Loudness of the microphone, from 0 to 1. */
  level: number;
  asleep: boolean;
  /** False keeps everything still, for people who prefer less motion. */
  moving: boolean;
  reaction: { name: Reaction; /** From 0 to 1. */ progress: number } | null;
}

/** The pose to move toward. */
export function poseFor(scene: Scene): Pose {
  const { mood, pointer, level, moving, reaction } = scene;
  // Standing still at time 0 gives each mood a fair picture.
  const time = moving ? scene.time : 0;
  const pose = { ...REST };
  pose.lift = Math.sin(time * 1.8) * 0.03;
  pose.leftArm += Math.sin(time * 1.8) * 0.025;
  pose.rightArm += Math.sin(time * 1.8) * 0.025;
  if (moving) {
    pose.headTurn = pointer.x * 0.55;
    pose.headDown = -pointer.y * 0.3;
    pose.lookX = pointer.x;
    pose.lookY = pointer.y;
    pose.spin = pointer.x * 0.18;
  }

  if (scene.asleep && !reaction) {
    Object.assign(pose, { eyes: 0, headDown: 0.3, headTurn: 0, headTilt: 0.12, spin: 0 });
    Object.assign(pose, { lift: -0.05, smile: 0.3, glow: 0.05 });
    return pose;
  }

  if (mood === "loading") {
    pose.eyes = 0.45;
    pose.headDown += 0.08;
    pose.glow = 0.35 + Math.sin(time * 3) * 0.3;
  } else if (mood === "listening") {
    pose.leanForward = 0.12;
    pose.headTilt = 0.2;
    pose.eyes = 1.15;
    pose.glow = 0.55 + level * 0.9;
    pose.stretch = level * 0.05;
    // A hand behind the ear.
    pose.rightArm = 0.72;
  } else if (mood === "thinking") {
    pose.headTurn = 0.32;
    pose.headDown = -0.2;
    pose.headTilt = -0.13 + Math.sin(time * 1.1) * 0.05;
    pose.lookX = 0.7;
    pose.lookY = 0.8;
    pose.smile = 0.1;
    pose.dots = 1;
    pose.leftArm = 0.5;
  } else if (mood === "answering") {
    pose.mouth = 0.45 + Math.sin(time * 11) * 0.3 + Math.sin(time * 6.3) * 0.2;
    pose.headDown += Math.sin(time * 4) * 0.05;
    pose.headTilt = Math.sin(time * 1.7) * 0.07;
    pose.leftArm = 0.3 + Math.sin(time * 2.6) * 0.14;
    pose.rightArm = 0.3 + Math.sin(time * 2.1 + 1) * 0.14;
    pose.glow = 0.7;
  } else if (mood === "sorry") {
    pose.headDown = 0.18;
    pose.headTilt = 0.12;
    pose.smile = -0.8;
    pose.eyes = 0.7;
    pose.glow = 0.1;
  }

  // A blink takes about a tenth of a second, at uneven times.
  if (moving && (time % 4.1 < 0.12 || time % 6.7 < 0.12)) pose.eyes = 0;
  if (reaction) react(pose, reaction.name, moving ? reaction.progress : 0.5, moving);
  return pose;
}

function react(pose: Pose, name: Reaction, progress: number, moving: boolean): void {
  // Rises and falls once.
  const swell = Math.sin(progress * Math.PI);
  pose.joy = 1;
  pose.smile = 1;
  pose.glow = 1;
  pose.dots = 0;
  if (name === "wave") {
    pose.rightArm = 0.85 + Math.sin(progress * Math.PI * 7) * 0.1;
    pose.headTilt = -0.16;
  } else if (name === "hop") {
    pose.lift = swell * 0.24;
    pose.stretch = Math.cos(progress * Math.PI * 2) * -0.1;
    pose.leftArm = pose.rightArm = swell * 0.7;
  } else if (name === "twirl") {
    // A full turn ends where it began, so without motion there is none.
    if (moving) pose.spin += (1 - Math.cos(progress * Math.PI)) * Math.PI;
    pose.lift = swell * 0.12;
    pose.leftArm = pose.rightArm = 0.5;
  } else if (name === "giggle") {
    pose.leanSideways = Math.sin(progress * Math.PI * 9) * 0.07;
    pose.stretch = Math.sin(progress * Math.PI * 12) * 0.035;
    pose.mouth = 0.6;
  } else {
    pose.leftArm = pose.rightArm = 0.88 + Math.sin(progress * Math.PI * 8) * 0.05;
    pose.lift = Math.abs(Math.sin(progress * Math.PI * 2)) * 0.18;
    pose.mouth = 0.5;
  }
}

/** Moves smoothly, at the same speed whatever the frame rate. */
export function approach(pose: Pose, target: Pose, seconds: number): void {
  for (const key of Object.keys(target) as (keyof Pose)[]) {
    // Blinks, words, and jumps are quick. Everything else takes its time.
    const speed = key === "eyes" || key === "mouth" || key === "lift" || key === "spin" ? 22 : 9;
    pose[key] += (target[key] - pose[key]) * (1 - Math.exp(-speed * seconds));
  }
}
