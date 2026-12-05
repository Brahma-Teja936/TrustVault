import { Download, Eye, Shield } from "lucide-react";

export function PermissionBadge({ permission }) {
  if (permission === "OWNER") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-800 border border-slate-200">
        <Shield className="w-3 h-3" />
        Owner
      </span>
    );
  }
  if (permission === "DOWNLOAD") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200">
        <Download className="w-3 h-3" />
        View & Download
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-700 border border-sky-200">
      <Eye className="w-3 h-3" />
      View Only
    </span>
  );
}

export function StatusBadge({ status }) {
  const active = status === "ACTIVE" || status === true;
  if (active) {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200">
        Active
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 border border-rose-200">
      {status === "REVOKED" ? "Revoked" : "Disabled"}
    </span>
  );
}

export function OutcomeBadge({ outcome }) {
  if (outcome === "SUCCESS") {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200">
        SUCCESS
      </span>
    );
  }
  if (outcome === "DENIED") {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 border border-amber-200">
        DENIED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 border border-rose-200">
      {outcome || "FAILURE"}
    </span>
  );
}
