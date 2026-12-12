import { forwardRef } from "react";
import { ChevronDown } from "lucide-react";

export const FormInput = forwardRef(function FormInput(
  { label, id, error, helperText, rightSlot, className = "", ...props },
  ref
) {
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={id} className="block text-[13px] font-medium text-[#171717]">
          {label}
        </label>
      )}
      <div className="relative">
        <input
          id={id}
          ref={ref}
          className={`w-full rounded-lg border bg-white px-3.5 py-2.5 text-sm text-[#171717] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 transition-colors ${
            error
              ? "border-rose-300 focus:border-rose-500 focus:ring-rose-200"
              : "border-[#E2E2E2] focus:border-[#171717] focus:ring-[#171717]/10"
          } ${rightSlot ? "pr-10" : ""} ${className}`}
          {...props}
        />
        {rightSlot && (
          <div className="absolute inset-y-0 right-0 flex items-center pr-3">{rightSlot}</div>
        )}
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {!error && helperText && <p className="text-xs text-[#6B7280]">{helperText}</p>}
    </div>
  );
});

export const FormSelect = forwardRef(function FormSelect(
  { label, id, error, children, className = "", ...props },
  ref
) {
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={id} className="block text-[13px] font-medium text-[#171717]">
          {label}
        </label>
      )}
      <div className="relative">
        <select
          id={id}
          ref={ref}
          className={`w-full appearance-none rounded-lg border bg-white px-3.5 py-2.5 pr-10 text-sm text-[#171717] focus:outline-none focus:ring-2 transition-colors ${
            error
              ? "border-rose-300 focus:border-rose-500 focus:ring-rose-200"
              : "border-[#E2E2E2] focus:border-[#171717] focus:ring-[#171717]/10"
          } ${className}`}
          {...props}
        >
          {children}
        </select>
        <ChevronDown className="w-4 h-4 text-[#525252] pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </div>
  );
});

export const FormTextarea = forwardRef(function FormTextarea(
  { label, id, error, helperText, className = "", ...props },
  ref
) {
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={id} className="block text-[13px] font-medium text-[#171717]">
          {label}
        </label>
      )}
      <textarea
        id={id}
        ref={ref}
        className={`w-full rounded-lg border bg-white px-3.5 py-2.5 text-sm text-[#171717] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 transition-colors ${
          error
            ? "border-rose-300 focus:border-rose-500 focus:ring-rose-200"
            : "border-[#E2E2E2] focus:border-[#171717] focus:ring-[#171717]/10"
        } ${className}`}
        {...props}
      />
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {!error && helperText && <p className="text-xs text-[#6B7280]">{helperText}</p>}
    </div>
  );
});
