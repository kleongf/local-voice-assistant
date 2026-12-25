import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Switch } from "@base-ui/react/switch";
import clsx from "clsx";
import type { ReactNode } from "react";

/** A box of rows. */
export function Rows({ children }: { children: ReactNode }) {
  return (
    <div className="divide-y divide-line rounded-card border border-line bg-surface">
      {children}
    </div>
  );
}

/** One setting: what it is on the left, and its control on the right. */
export function Row({
  label,
  about,
  children,
}: {
  label: string;
  about?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-13 flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-2.5">
      <div className="min-w-40 flex-1">
        <p className="text-[13.5px] font-medium">{label}</p>
        {about && <p className="text-[12.5px] text-ink-3">{about}</p>}
      </div>
      {children}
    </div>
  );
}

/** A few choices side by side, of which one is on. Small ones fit beside the text box's buttons. */
export function Choices<Value extends string>({
  label,
  value,
  choices,
  small = false,
  onChange,
}: {
  label: string;
  value: Value;
  choices: { value: Value; label: string; title?: string; icon?: ReactNode }[];
  small?: boolean;
  onChange: (value: Value) => void;
}) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={(chosen) => onChange(chosen)}
      className="flex rounded-[9px] bg-field p-0.5"
    >
      {choices.map((choice) => (
        <Radio.Root
          key={choice.value}
          value={choice.value}
          aria-label={choice.label}
          title={small ? `${choice.label}: ${choice.title}` : choice.title}
          className={clsx(
            "flex cursor-pointer items-center gap-1.5 rounded-[7px] font-medium text-ink-2 transition-colors duration-150 hover:text-ink data-checked:bg-surface data-checked:text-accent-ink data-checked:shadow-btn",
            small ? "h-6 px-1.5 text-[12px]" : "h-7 px-2.5 text-[12.5px]",
          )}
        >
          {choice.icon}
          {small ? <span className="name">{choice.label}</span> : choice.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

export function Toggle({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <Switch.Root
      aria-label={label}
      checked={on}
      onCheckedChange={onChange}
      className="flex h-6 w-10 cursor-pointer rounded-full bg-ink-3 p-0.5 transition-colors duration-150 data-checked:bg-accent-fill"
    >
      <Switch.Thumb className="size-5 rounded-full bg-surface shadow-xs transition-transform duration-150 data-checked:translate-x-4" />
    </Switch.Root>
  );
}
