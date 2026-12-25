import type { ReactNode } from "react";

/** One titled part of a page. */
export default function Part({
  title,
  about,
  action,
  children,
}: {
  title: string;
  about?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <div className="mb-2.5 flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-semibold">{title}</h2>
          {about && <p className="text-[12.5px] text-ink-3">{about}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
