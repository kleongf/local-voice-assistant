import clsx from "clsx";
import { type ComponentProps, type DragEvent, type ReactNode, useRef, useState } from "react";

/** A button that opens the file dialog. */
export function FilePicker({
  onFiles,
  ...button
}: { onFiles: (files: File[]) => void } & ComponentProps<"button">) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button {...button} type="button" onClick={() => input.current?.click()} />
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          // So that the same file can be chosen again.
          event.target.value = "";
        }}
      />
    </>
  );
}

/** Takes files that are dropped on it. */
export function DropArea({
  onFiles,
  className,
  children,
}: {
  onFiles: (files: File[]) => void;
  className?: string;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  return (
    <div
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        // assistant-ui's text box would take the files as well.
        event.stopPropagation();
        setOver(false);
        onFiles([...event.dataTransfer.files]);
      }}
      className={clsx("relative", className)}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-[14px] border-2 border-dashed border-accent bg-surface/90 text-[13px] font-medium text-accent-ink">
          Drop files to add them
        </div>
      )}
    </div>
  );
}
