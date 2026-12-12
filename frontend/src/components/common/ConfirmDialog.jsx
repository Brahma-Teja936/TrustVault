import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "./Button";

export function ConfirmDialog({
  open,
  title,
  message,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  confirmVariant = "danger",
  loading = false,
  onConfirm,
  onCancel,
}) {
  useEffect(() => {
    if (!open || loading) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        onCancel?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, loading, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onMouseDown={(e) => {
        if (!loading && e.target === e.currentTarget) {
          onCancel?.();
        }
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#EBEBEB] bg-white p-6 shadow-xl">
        <div className="flex items-start gap-3.5">
          <div className="rounded-xl bg-[#FFF2F0] p-2.5 text-rose-600 shrink-0 border border-[#F1C5D8]/50">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="flex-1">
            <h3 id="confirm-dialog-title" className="text-base font-semibold text-[#171717]">
              {title}
            </h3>
            <p className="mt-1.5 text-sm text-[#6B7280] leading-relaxed">
              {message || description}
            </p>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2.5">
          <Button variant="outline" disabled={loading} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button variant={confirmVariant} disabled={loading} onClick={onConfirm}>
            {loading ? "Processing..." : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
