import { Loader2 } from "lucide-react";

export function LoadingSpinner({ label = "Loading..." }) {
  return (
    <div className="flex items-center justify-center gap-2.5 py-12 text-sm text-slate-500">
      <Loader2 className="w-5 h-5 animate-spin text-slate-700" />
      <span>{label}</span>
    </div>
  );
}
