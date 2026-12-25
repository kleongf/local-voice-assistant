import type { Update, UpdateState } from "@shared/types";
import { changeSettings, useSettings } from "../settings";
import { useStore } from "../store";
import Part from "./Part";
import { Row, Rows, Toggle } from "./SettingControls";

const plain =
  "h-8 shrink-0 rounded-control px-3 text-[13px] font-medium shadow-btn hover:bg-hover disabled:opacity-50";
const main =
  "h-8 shrink-0 rounded-control bg-accent-fill px-3 text-[13px] font-medium text-on-accent hover:opacity-90";

const megabytes = (bytes: number) => Math.round(bytes / 1e6);

/** On the settings page. */
export default function Updates() {
  const checkUpdates = useSettings((settings) => settings.checkUpdates);
  const update = useStore((state) => state.update);
  if (!update) return null;
  const { version, now } = update;
  return (
    <Part title="Updates">
      <Rows>
        <Row label={`This is version ${version}`} about={<Status now={now} named />}>
          <Buttons now={now} canCheck />
        </Row>
        {"update" in now && now.update && now.update.notes.length > 0 && (
          <div className="px-3.5 py-3">
            <p className="text-[13.5px] font-medium">New in {now.update.version}</p>
            <Notes update={now.update} />
          </div>
        )}
        {now.state !== "off" && (
          <Row
            label="Look for updates by itself"
            about="Asks GitHub when the app opens, and every four hours. Nothing is installed until you click Update."
          >
            <Toggle
              label="Look for updates by itself"
              on={checkUpdates}
              onChange={(on) => changeSettings({ checkUpdates: on })}
            />
          </Row>
        )}
      </Rows>
    </Part>
  );
}

/** Above the bottom of the sidebar, while there is something to install. */
export function UpdateCard() {
  const now = useStore((state) => state.update?.now);
  if (!now || !("update" in now) || !now.update) return null;
  return (
    <section
      aria-label="Update"
      className="mx-2 mb-2 shrink-0 rounded-card bg-surface p-2.5 shadow-btn"
    >
      <p className="text-[13px] font-medium">Version {now.update.version}</p>
      <div className="mt-0.5 mb-2 text-[12px] text-ink-2">
        <Status now={now} />
      </div>
      <Buttons now={now} />
    </section>
  );
}

/** With `named`, says which version it is about. */
function Status({ now, named = false }: { now: UpdateState; named?: boolean }) {
  switch (now.state) {
    case "off":
      return now.reason;
    case "none":
      return now.checkedAt === null
        ? "Not checked yet."
        : `This was the newest version at ${new Date(now.checkedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`;
    case "checking":
      return "Checking…";
    case "available":
      return `${named ? `Version ${now.update.version} is ready` : "Ready"} to download, ${megabytes(now.update.size)} MB. The app restarts afterwards.`;
    case "downloading":
      return <Progress done={now.done} total={now.update.size} />;
    case "waiting":
      return "Restarts when the current answer or your message is finished.";
    case "installing":
      return "Restarting…";
    case "failed":
      return (
        <span role="alert" className="text-red-ink">
          {now.message}
        </span>
      );
  }
}

function Progress({ done, total }: { done: number; total: number }) {
  const percent = Math.min(100, Math.round((done / total) * 100));
  return (
    <span className="block">
      <span className="tabular-nums">
        {percent < 100 ? `Downloading, ${percent}%` : "Checking the download…"}
      </span>
      <span
        role="progressbar"
        aria-label="Downloading the update"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-hover-2"
      >
        <span
          className="block h-full rounded-full bg-accent transition-[width] duration-300"
          style={{ width: `${percent}%` }}
        />
      </span>
    </span>
  );
}

function Buttons({ now, canCheck = false }: { now: UpdateState; canCheck?: boolean }) {
  const { assistant } = window;
  const install = (label: string) => (
    <button type="button" className={main} onClick={() => void assistant.installUpdate()}>
      {label}
    </button>
  );
  switch (now.state) {
    case "available":
      return install("Update");
    case "failed":
      if (now.update) return install("Try again");
      break;
    case "downloading":
    case "waiting":
      return (
        <button type="button" className={plain} onClick={() => void assistant.cancelUpdate()}>
          Cancel
        </button>
      );
    case "off":
    case "installing":
      return null;
  }
  if (!canCheck) return null;
  return (
    <button
      type="button"
      className={plain}
      disabled={now.state === "checking"}
      onClick={() => void assistant.checkForUpdate()}
    >
      Check now
    </button>
  );
}

function Notes({ update }: { update: Update }) {
  return (
    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12.5px] text-ink-2">
      {update.notes.slice(0, 8).map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  );
}
