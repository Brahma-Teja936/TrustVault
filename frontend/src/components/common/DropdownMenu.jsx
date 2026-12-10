import { useEffect, useRef, useState } from "react";
import { MoreVertical } from "lucide-react";

export function DropdownMenu({ items = [], trigger }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function onDocClick(e) {
      if (ref.current && !ref.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  return (
    <div className="relative inline-block text-left" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F3F3F3] hover:text-[#171717] cursor-pointer"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {trigger || <MoreVertical className="w-4 h-4" />}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-1.5 w-44 rounded-xl border border-[#EBEBEB] bg-white py-1.5 shadow-lg"
        >
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onClick?.();
                }}
                className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium hover:bg-[#F5F5F5] cursor-pointer ${
                  item.danger ? "text-rose-600" : "text-[#171717]"
                }`}
              >
                {Icon && <Icon className="w-3.5 h-3.5" />}
                {item.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
