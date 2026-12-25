import type { SetupState } from "@shared/types";

const gigabytes = (bytes: number) => (bytes / 1e9).toFixed(1);

/** First launch: installing Python and downloading the models. */
export default function SetupScreen({ setup }: { setup: SetupState }) {
  return (
    <div className="drag flex flex-1 items-center justify-center p-8">
      <div className="no-drag w-full max-w-sm rounded-window bg-surface p-6 shadow-raised">
        {setup.state === "error" ? (
          <>
            <h1 className="text-[15px] font-semibold">Setup didn’t finish</h1>
            <p role="alert" className="mt-1.5 text-[13px] text-ink-2">
              {setup.message}
            </p>
            <button
              type="button"
              onClick={() => void window.assistant.retrySetup()}
              className="mt-4 h-8 rounded-control bg-accent-fill px-3 text-[13px] font-medium text-on-accent"
            >
              Try again
            </button>
          </>
        ) : (
          <>
            <h1 className="text-[15px] font-semibold">Setting up your assistant</h1>
            <p className="mt-1.5 text-[13px] text-ink-2">
              This happens once. Afterwards everything runs on this Mac, even without internet.
            </p>
            <Progress setup={setup} />
          </>
        )}
      </div>
    </div>
  );
}

function Progress({ setup }: { setup: SetupState }) {
  const downloading = setup.state === "downloading" && setup.total > 0;
  const part = downloading ? setup.done / setup.total : 0;
  const label = downloading
    ? `Downloading the models: ${gigabytes(setup.done)} of ${gigabytes(setup.total)} GB`
    : "Installing Python packages";
  return (
    <div className="mt-5">
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={downloading ? Math.round(part * 100) : undefined}
        className="h-1.5 overflow-hidden rounded-full bg-hover-2"
      >
        <div
          className={`h-full rounded-full bg-accent transition-[width] duration-500 ${downloading ? "" : "w-1/3 animate-pulse"}`}
          style={downloading ? { width: `${part * 100}%` } : undefined}
        />
      </div>
      <p className="mt-2 text-[12px] text-ink-2 tabular-nums">{label}</p>
    </div>
  );
}
