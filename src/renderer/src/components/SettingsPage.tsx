import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Slider } from "@base-ui/react/slider";
import {
  type Action,
  ACTIONS,
  type AvatarId,
  AVATARS,
  keysFor,
  type Palette,
  type PaletteId,
  PALETTES,
  paletteOf,
} from "@shared/settings";
import clsx from "clsx";
import { Monitor, Moon, RotateCcw, Sun } from "lucide-react";
import { type CSSProperties, type KeyboardEvent, useState } from "react";
import { keysOf, problemWith, showKeys } from "../keys";
import { changeSettings, useSettings } from "../settings";
import { setSettingsOpen } from "../store";
import PageFrame from "./PageFrame";
import Part from "./Part";
import Updates from "./Updates";
import Usage from "./Usage";
import { Choices, Row, Rows, Toggle } from "./SettingControls";

export default function SettingsPage() {
  return (
    <PageFrame title="Settings">
      <div className="flex items-center justify-between">
        <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Settings</h2>
        <button
          type="button"
          onClick={() => setSettingsOpen(false)}
          className="h-8 rounded-control bg-accent-fill px-3 text-[13px] font-medium text-on-accent hover:opacity-90"
        >
          Done
        </button>
      </div>
      <Updates />
      <Appearance />
      <AvatarPart />
      <Writing />
      <Usage />
      <Shortcuts />
    </PageFrame>
  );
}

function Appearance() {
  const { mode, palette, textSize } = useSettings();
  return (
    <Part title="Appearance">
      <Rows>
        <Row label="Mode">
          <Choices
            label="Mode"
            value={mode}
            onChange={(chosen) => changeSettings({ mode: chosen })}
            choices={[
              { value: "system", label: "Same as Mac", icon: <Monitor size={14} /> },
              { value: "light", label: "Light", icon: <Sun size={14} /> },
              { value: "dark", label: "Dark", icon: <Moon size={14} /> },
            ]}
          />
        </Row>
        <div className="px-3.5 py-3">
          <p className="mb-2.5 text-[13.5px] font-medium">Colors</p>
          <Palettes />
          {palette === "custom" && <HueSlider />}
        </div>
        <Row label="Text size" about="For messages and the text box.">
          <Choices
            label="Text size"
            value={textSize}
            onChange={(chosen) => changeSettings({ textSize: chosen })}
            choices={[
              { value: "small", label: "Small" },
              { value: "medium", label: "Medium" },
              { value: "large", label: "Large" },
            ]}
          />
        </Row>
      </Rows>
    </Part>
  );
}

function AvatarPart() {
  const { avatarVisible, avatarCharacter } = useSettings();
  return (
    <Part title="Avatar">
      <Rows>
        <Row
          label="Show the avatar"
          about="It rests while nothing happens, and draws less while the model answers."
        >
          <Toggle
            label="Show the avatar"
            on={avatarVisible}
            onChange={(on) => changeSettings({ avatarVisible: on })}
          />
        </Row>
        <Row label="Character" about="It takes its color from the palette.">
          <Choices
            label="Character"
            value={avatarCharacter}
            onChange={(chosen) => changeSettings({ avatarCharacter: chosen })}
            choices={(Object.keys(AVATARS) as AvatarId[]).map((id) => ({
              value: id,
              label: AVATARS[id],
            }))}
          />
        </Row>
      </Rows>
    </Part>
  );
}

function Palettes() {
  const settings = useSettings();
  const choices: [PaletteId, string, Palette][] = [
    ...Object.entries(PALETTES).map(([id, palette]): [PaletteId, string, Palette] => [
      id as PaletteId,
      palette.name,
      palette,
    ]),
    ["custom", "Custom", paletteOf({ ...settings, palette: "custom" })],
  ];
  return (
    <RadioGroup
      aria-label="Colors"
      value={settings.palette}
      onValueChange={(chosen) => changeSettings({ palette: chosen })}
      className="grid grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-2"
    >
      {choices.map(([id, name, { hue, hue2, tint }]) => (
        <Radio.Root
          key={id}
          value={id}
          className="cursor-pointer overflow-hidden rounded-card text-left shadow-btn transition-shadow duration-150 data-checked:shadow-[0_0_0_2px_var(--accent)]"
        >
          <span
            aria-hidden
            className="palette-sample flex h-12 items-center gap-1.5 px-2.5"
            style={{ "--hue": hue, "--hue-2": hue2, "--tint": tint } as CSSProperties}
          >
            <span className="size-5 rounded-full" />
            <span className="size-3.5 rounded-full" />
          </span>
          <span className="block px-2.5 py-1.5 text-[12.5px] font-medium">{name}</span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

function HueSlider() {
  const hue = useSettings((settings) => settings.customHue);
  return (
    <Slider.Root
      value={hue}
      min={0}
      max={360}
      onValueChange={(value) => useSettings.setState({ customHue: value })}
      // Saved when it is let go, not at every step on the way.
      onValueCommitted={(value) => changeSettings({ customHue: value })}
      className="mt-4 mb-1"
    >
      <Slider.Control className="flex h-6 cursor-pointer items-center">
        <Slider.Track className="hue-track h-3 w-full rounded-full">
          <Slider.Thumb
            aria-label="Custom color"
            className="size-5 rounded-full border-[3px] border-white bg-accent shadow-raised has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
          />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  );
}

function Writing() {
  const { sendKeys, keyHints } = useSettings();
  return (
    <Part title="Writing">
      <Rows>
        <Row
          label="Send with"
          about={sendKeys === "enter" ? "⇧ Enter starts a new line." : "Enter starts a new line."}
        >
          <Choices
            label="Send with"
            value={sendKeys}
            onChange={(chosen) => changeSettings({ sendKeys: chosen })}
            choices={[
              { value: "enter", label: "Enter" },
              { value: "command-enter", label: "⌘ Enter" },
            ]}
          />
        </Row>
        <Row label="Show keys under the text box">
          <Toggle
            label="Show keys under the text box"
            on={keyHints}
            onChange={(on) => changeSettings({ keyHints: on })}
          />
        </Row>
      </Rows>
    </Part>
  );
}

function Shortcuts() {
  const changed = useSettings((settings) => Object.keys(settings.keys).length > 0);
  return (
    <Part
      title="Shortcuts"
      about="Click a shortcut, then press the new keys. Esc always stops an answer or a recording."
      action={
        changed && (
          <button
            type="button"
            onClick={() => changeSettings({ keys: {} })}
            className="h-8 shrink-0 rounded-control px-3 text-[13px] font-medium shadow-btn hover:bg-hover"
          >
            Reset all
          </button>
        )
      }
    >
      <Rows>
        {(Object.keys(ACTIONS) as Action[]).map((action) => (
          <ShortcutRow key={action} action={action} />
        ))}
      </Rows>
    </Part>
  );
}

function ShortcutRow({ action }: { action: Action }) {
  const settings = useSettings();
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { label, keys: usual } = ACTIONS[action];
  const keys = keysFor(settings, action);

  const choose = (chosen: string) => {
    const others = { ...settings.keys };
    delete others[action];
    changeSettings({ keys: chosen === usual ? others : { ...others, [action]: chosen } });
  };
  const stopWaiting = () => {
    setWaiting(false);
    setProblem(null);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!waiting) return;
    // Tab still moves on, for those who use the keyboard alone.
    if (event.key === "Tab") return;
    event.preventDefault();
    // The keys should not also do what they do now.
    event.stopPropagation();
    if (event.key === "Escape") return stopWaiting();
    const pressed = keysOf(event.nativeEvent);
    if (!pressed || event.repeat) return;
    const found = problemWith(settings, action, pressed);
    setProblem(found);
    if (found) return;
    choose(pressed);
    setWaiting(false);
  };

  return (
    <Row
      label={label}
      about={
        problem ? (
          <span role="alert" className="text-red-ink">
            {problem}
          </span>
        ) : (
          action === "microphone" && "Tap to start and stop, or hold while you speak."
        )
      }
    >
      {keys !== usual && !waiting && (
        <button
          type="button"
          aria-label={`Reset the shortcut for ${label}`}
          title={`Back to ${showKeys(usual)}`}
          onClick={() => {
            const taken = problemWith(settings, action, usual);
            setProblem(taken);
            if (!taken) choose(usual);
          }}
          className="-mr-2 flex size-7 items-center justify-center rounded-[8px] text-ink-3 hover:bg-hover hover:text-ink"
        >
          <RotateCcw size={14} />
        </button>
      )}
      <button
        type="button"
        aria-label={`Shortcut for ${label}: ${waiting ? "press the new keys" : showKeys(keys)}`}
        onClick={() => setWaiting(true)}
        onKeyDown={onKeyDown}
        // Space clicks a button when it is let go.
        onKeyUp={(event) => waiting && event.preventDefault()}
        onBlur={stopWaiting}
        className={clsx(
          "h-7 min-w-14 rounded-[7px] px-2.5 text-[12.5px] font-medium transition-colors duration-150",
          waiting
            ? "bg-accent-tint text-accent-ink shadow-[0_0_0_2px_var(--accent)]"
            : "bg-field text-ink shadow-hairline hover:bg-hover-2",
        )}
      >
        {waiting ? "Press keys…" : showKeys(keys)}
      </button>
    </Row>
  );
}
