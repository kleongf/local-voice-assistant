import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useState } from "react";

/** What to ask before something is deleted for good. */
export interface Question {
  title: string;
  text: string;
  action: () => void;
}

export default function DeleteDialog({
  question,
  onClose,
}: {
  question: Question | null;
  onClose: () => void;
}) {
  // Keeps the words on screen while the dialog fades out.
  const [shown, setShown] = useState(question);
  if (question && question !== shown) setShown(question);
  return (
    <AlertDialog.Root open={question !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-black/30 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 w-80 -translate-x-1/2 -translate-y-1/2 rounded-window bg-surface p-5 text-ink shadow-overlay outline-none">
          <AlertDialog.Title className="text-[15px] font-semibold">
            {shown?.title}
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-1.5 text-[13px] text-ink-2">
            {shown?.text}
          </AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Close className="h-8 rounded-control px-3 text-[13px] font-medium shadow-btn hover:bg-hover">
              Cancel
            </AlertDialog.Close>
            <AlertDialog.Close
              onClick={() => shown?.action()}
              className="h-8 rounded-control bg-red-ink px-3 text-[13px] font-medium text-surface hover:opacity-90"
            >
              Delete
            </AlertDialog.Close>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
