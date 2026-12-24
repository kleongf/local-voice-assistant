import type { ReactNode } from "react";

/** The frame of a page that is not a chat. */
export default function PageFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <header className="drag flex h-13 shrink-0 items-center justify-center px-16">
        <h1 className="truncate text-[13px] font-medium text-ink-2">{title}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-180 flex-col gap-7 px-5 pt-2 pb-10">
          {children}
        </div>
      </div>
    </>
  );
}
