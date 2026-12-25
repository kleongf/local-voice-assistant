import { AVATARS } from "@shared/settings";
import clsx from "clsx";
import { Bot, BotOff } from "lucide-react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { MOOD_WORDS, moodFor } from "../avatar/mood";
import type { Stage } from "../avatar/stage";
import { toggleAvatar, useSettings } from "../settings";
import { useKeys } from "../shortcuts";
import { useStore } from "../store";
import { useVoice } from "../voice";

/** Moving the pointer less than this is a click, not a drag. */
const DRAG_PIXELS = 5;

/**
 * There is one avatar, which moves between places, so that its 3D code and
 * its share of the graphics memory are loaded once, and only when needed.
 */
let stage: Promise<Stage> | null = null;

function openStage(): Promise<Stage> {
  stage ??= import("../avatar/stage").then(({ Stage }) => {
    const { avatarCharacter } = useSettings.getState();
    return new Stage(avatarCharacter);
  });
  return stage;
}

useSettings.subscribe(({ avatarVisible, avatarCharacter }, before) => {
  if (!avatarVisible) {
    stage?.then((open) => open.dispose()).catch(() => {});
    stage = null;
  } else if (avatarCharacter !== before.avatarCharacter) {
    stage?.then((open) => open.setCharacter(avatarCharacter)).catch(() => {});
  }
});

const useMood = () => {
  const voice = useVoice((state) => state.phase);
  return useStore((state) => moodFor({ ...state, voice }));
};

export default function Avatar({ className }: { className?: string }) {
  const visible = useSettings((state) => state.avatarVisible);
  return visible ? <Place className={className} /> : null;
}

/** The welcome screen has a bigger one. */
export function SidebarAvatar({ className }: { className?: string }) {
  const welcoming = useStore(
    ({ page, settingsOpen, messages, status: { setup } }) =>
      !settingsOpen &&
      page === "chat" &&
      messages.length === 0 &&
      (setup.state === "checking" || setup.state === "done"),
  );
  return welcoming ? null : (
    <Avatar className={clsx("shrink-0 [@media(max-height:560px)]:hidden", className)} />
  );
}

function Place({ className }: { className?: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<Stage | null>(null);
  const [failed, setFailed] = useState(false);
  const pointer = useRef<{ x: number; dragged: boolean } | null>(null);
  const name = useSettings((state) => AVATARS[state.avatarCharacter]);
  const mood = useMood();

  useEffect(() => {
    const place = button.current!;
    let current = true;
    let attached: Stage | null = null;
    openStage().then(
      (ready) => {
        if (!current) return;
        attached = ready;
        ready.attach(place);
        setOpen(ready);
      },
      (error: unknown) => {
        console.error("The avatar cannot be drawn.", error);
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
      attached?.detach(place);
    };
  }, []);

  useEffect(() => open?.setMood(mood), [open, mood]);
  useEffect(() => {
    if (open) return useVoice.subscribe(({ level }) => open.setLevel(level));
  }, [open]);

  const onPointerMove = (event: PointerEvent) => {
    const start = pointer.current;
    if (!start || !event.buttons) return;
    const moved = event.clientX - start.x;
    if (!start.dragged && Math.abs(moved) < DRAG_PIXELS) return;
    pointer.current = { x: event.clientX, dragged: true };
    open?.drag(moved);
  };

  // Without WebGL there is nothing to show.
  if (failed) return null;
  return (
    <button
      ref={button}
      type="button"
      aria-label={`${name} avatar, ${MOOD_WORDS[mood]}`}
      title="Click to play, or drag to turn"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pointer.current = { x: event.clientX, dragged: false };
      }}
      onPointerMove={onPointerMove}
      onLostPointerCapture={() => {
        if (pointer.current?.dragged) open?.drop();
      }}
      onClick={() => {
        // A drag ends with a click too.
        if (!pointer.current?.dragged) open?.poke();
        pointer.current = null;
      }}
      className={clsx("no-drag relative touch-none rounded-card select-none", className)}
    />
  );
}

export function AvatarSwitch({ className }: { className?: string }) {
  const visible = useSettings((state) => state.avatarVisible);
  const label = visible ? "Hide avatar" : "Show avatar";
  const keys = useKeys("avatar");
  return (
    <button
      type="button"
      aria-label={label}
      title={`${label} (${keys})`}
      className={className}
      onClick={toggleAvatar}
    >
      {visible ? <Bot size={17} /> : <BotOff size={17} />}
    </button>
  );
}
