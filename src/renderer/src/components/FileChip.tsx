import { fileTone } from "../colors";
import { FileText, LoaderCircle, X } from "lucide-react";

export default function FileChip({
  name,
  reading = false,
  onRemove,
}: {
  name: string;
  reading?: boolean;
  onRemove?: () => void;
}) {
  return (
    <li
      title={name}
      aria-busy={reading}
      className="flex h-7 max-w-60 min-w-0 items-center gap-1.5 rounded-[8px] bg-surface pr-2 pl-2 text-[12.5px] text-ink-2 shadow-btn"
    >
      {reading ? (
        <LoaderCircle size={13} className="shrink-0 animate-spin" />
      ) : (
        <FileText size={13} style={fileTone(name)} className="tone-ink shrink-0" />
      )}
      <span className="truncate">{name}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${name}`}
          onClick={onRemove}
          className="-mr-1 flex size-5 shrink-0 items-center justify-center rounded-[5px] text-ink-3 hover:bg-hover-2 hover:text-ink"
        >
          <X size={12} />
        </button>
      )}
    </li>
  );
}
