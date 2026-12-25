import { lastDays } from "@shared/days";
import type { DayUsage } from "@shared/types";
import clsx from "clsx";
import { useEffect, useState } from "react";
import { showError, useStore } from "../store";
import Part from "./Part";
import { Choices } from "./SettingControls";

const whole = (value: number) => Math.round(value).toLocaleString("en-US");
const plural = (value: number, unit: string) =>
  `${whole(value)} ${unit}${Math.round(value) === 1 ? "" : "s"}`;
const speech = (seconds: number) =>
  seconds < 60 ? plural(seconds, "second") : `${(seconds / 60).toFixed(1)} minutes`;

const compact = new Intl.NumberFormat("en-US", { notation: "compact" });
const short = (value: number) => compact.format(value);

const METRICS = {
  messages: {
    label: "Messages",
    about: "Messages you sent.",
    value: (day: DayUsage) => day.messages,
    show: (value: number) => plural(value, "message"),
    tick: short,
  },
  written: {
    label: "Written",
    about: "Tokens the model wrote, with its thinking, titles, and summaries.",
    value: (day: DayUsage) => day.written,
    show: (value: number) => plural(value, "token"),
    tick: short,
  },
  read: {
    label: "Read",
    about: "Tokens the model read, without those it still remembered.",
    value: (day: DayUsage) => day.read,
    show: (value: number) => plural(value, "token"),
    tick: short,
  },
  speech: {
    label: "Voice",
    about: "Time you recorded.",
    value: (day: DayUsage) => day.speechSeconds,
    show: speech,
    tick: (seconds: number) =>
      seconds < 60 ? `${Math.round(seconds)} s` : `${(seconds / 60).toFixed(1)} min`,
  },
};
type Metric = keyof typeof METRICS;

const RANGES = { "7": 7, "30": 30, "90": 90 };
type Range = keyof typeof RANGES;

/** "2026-12-24" as a short date. */
const showDay = (day: string, weekday = false) =>
  new Date(`${day}T12:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(weekday && { weekday: "short" }),
  });

/** What was done each day, as a chart and as a table. */
export default function Usage() {
  const [usage, setUsage] = useState<DayUsage[]>([]);
  const [metric, setMetric] = useState<Metric>("messages");
  const [range, setRange] = useState<Range>("30");
  // An answer can end while this page is open.
  const chats = useStore((state) => state.chats);
  useEffect(() => {
    window.assistant.getUsage().then(setUsage, showError);
  }, [chats]);

  const { about, value, show, tick } = METRICS[metric];
  const byDay = new Map(usage.map((day) => [day.day, day]));
  const days = lastDays(RANGES[range]).map((day) => {
    const found = byDay.get(day);
    return { day, amount: found ? value(found) : 0 };
  });
  const total = days.reduce((sum, { amount }) => sum + amount, 0);

  return (
    <Part
      title="Usage by day"
      about="Counted on this Mac only. Deleting a chat does not change it."
    >
      <div className="mb-3 flex flex-wrap gap-2">
        <Choices
          label="Days"
          value={range}
          onChange={setRange}
          choices={(Object.keys(RANGES) as Range[]).map((id) => ({
            value: id,
            label: `${id} days`,
          }))}
        />
        <Choices
          label="What to count"
          value={metric}
          onChange={setMetric}
          choices={(Object.keys(METRICS) as Metric[]).map((id) => ({
            value: id,
            label: METRICS[id].label,
          }))}
        />
      </div>
      <div className="rounded-card border border-line bg-surface px-3.5 py-3">
        <p className="text-[18px] font-semibold tracking-[-0.01em]">
          {show(total)} in {range} days
        </p>
        <p className="text-[12.5px] text-ink-3">
          {show(days.at(-1)!.amount)} today. {about}
        </p>
        <Chart days={days} show={show} tick={tick} />
        <Table days={days} label={METRICS[metric].label} show={show} />
      </div>
    </Part>
  );
}

interface Shown {
  days: { day: string; amount: number }[];
  show: (value: number) => string;
}

/** The next round number that is at least this large, and has a round half. */
function roundUp(value: number): number {
  const step = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 4, 6, 10].map((times) => times * step).find((top) => top >= value)!;
}

function Chart({ days, show, tick }: Shown & { tick: (value: number) => string }) {
  const [pointed, setPointed] = useState<number | null>(null);
  const most = Math.max(...days.map(({ amount }) => amount));
  if (most === 0) {
    return (
      <p className="flex h-40 items-center justify-center text-[13px] text-ink-3">
        Nothing in these days yet.
      </p>
    );
  }
  const top = roundUp(most);
  const over = pointed === null ? undefined : days[pointed];
  return (
    // The table below says the same to those who cannot see this.
    <div aria-hidden className="mt-4 pr-13">
      <div className="relative h-36" onPointerLeave={() => setPointed(null)}>
        {[1, 0.5].map((share) => (
          <div
            key={share}
            className="absolute inset-x-0 border-t border-line"
            style={{ top: `${(1 - share) * 100}%` }}
          >
            {(share === 1 || top >= 2) && (
              <span className="absolute -right-13 w-12 -translate-y-1/2 text-[11px] text-ink-3 tabular-nums">
                {tick(top * share)}
              </span>
            )}
          </div>
        ))}
        <div className="absolute inset-0 flex border-b border-line-strong">
          {days.map(({ day, amount }, index) => (
            <div
              key={day}
              data-day={day}
              onPointerEnter={() => setPointed(index)}
              className="flex h-full min-w-0 flex-1 items-end justify-center px-px"
            >
              <div
                className={clsx(
                  "w-full max-w-6 rounded-t-[4px]",
                  pointed === index ? "bg-accent-ink" : "bg-accent",
                )}
                style={{ height: `${(amount / top) * 100}%`, minHeight: amount ? 2 : 0 }}
              />
            </div>
          ))}
        </div>
        {over && (
          <div
            className="pointer-events-none absolute bottom-full z-10 mb-1 rounded-[8px] bg-surface px-2.5 py-1.5 text-[12px] whitespace-nowrap shadow-overlay"
            style={{
              left: `${((pointed! + 0.5) / days.length) * 100}%`,
              transform: `translateX(-${((pointed! + 0.5) / days.length) * 100}%)`,
            }}
          >
            <strong className="font-semibold">{show(over.amount)}</strong>{" "}
            <span className="text-ink-3">{showDay(over.day, true)}</span>
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-ink-3">
        <span>{showDay(days[0]!.day)}</span>
        <span>{showDay(days[Math.floor(days.length / 2)]!.day)}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

function Table({ days, label, show }: Shown & { label: string }) {
  const used = days.filter(({ amount }) => amount > 0).reverse();
  if (!used.length) return null;
  return (
    <details className="mt-3 text-[12.5px]">
      <summary className="w-fit cursor-pointer text-ink-2 hover:text-ink">Show as a table</summary>
      <table className="mt-2 w-full">
        <thead className="text-left text-ink-3">
          <tr>
            <th className="py-1 font-medium">Day</th>
            <th className="py-1 text-right font-medium">{label}</th>
          </tr>
        </thead>
        <tbody>
          {used.map(({ day, amount }) => (
            <tr key={day} className="border-t border-line">
              <td className="py-1">{showDay(day, true)}</td>
              <td className="py-1 text-right tabular-nums">{show(amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
