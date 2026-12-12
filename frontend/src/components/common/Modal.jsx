import { useEffect } from "react";
import { X } from "lucide-react";

export function Modal({ open, title, onClose, children, footer, maxWidthClass = "max-w-lg" }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose?.();
        }
      }}
    >
      <div
        className={`w-full ${maxWidthClass} rounded-2xl border border-[#EBEBEB] bg-white shadow-xl overflow-hidden`}
      >
        <div className="flex items-center justify-between border-b border-[#EBEBEB] px-6 py-4">
          <h3 className="text-base font-semibold text-[#171717]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F5F5F5] hover:text-[#171717] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6">{children}</div>
        {footer && (
          <div className="flex justify-end gap-2.5 border-t border-[#EBEBEB] bg-[#FAFAFA] px-6 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
