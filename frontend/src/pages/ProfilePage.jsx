import { ShieldCheck, User } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { StatusBadge } from "../components/Badges";
import { formatDateTime } from "../utils/format";

export function ProfilePage() {
  const { user } = useAuth();

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">User Profile</h1>
        <p className="text-sm text-slate-500 mt-1">Your verified account identity and session security posture.</p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-900 text-white">
            <User className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-slate-900">{user?.name}</h2>
            <p className="text-sm text-slate-500">{user?.email}</p>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-slate-200 pt-5 text-sm">
          <div>
            <dt className="text-xs text-slate-500">Account Role</dt>
            <dd className="mt-1 font-semibold text-slate-900">{user?.role}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Account Status</dt>
            <dd className="mt-1">
              <StatusBadge status={user?.is_active} />
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Member Since</dt>
            <dd className="mt-1 text-slate-800">{formatDateTime(user?.created_at)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Last Login</dt>
            <dd className="mt-1 text-slate-800">{formatDateTime(user?.last_login_at)}</dd>
          </div>
        </dl>

        <div className="flex items-start gap-3 rounded-lg bg-slate-50 p-4 border border-slate-200 text-xs text-slate-600">
          <ShieldCheck className="w-4 h-4 text-slate-800 shrink-0 mt-0.5" />
          <span>
            Your session uses an HttpOnly server-side cookie with CSRF protection and per-request active-account verification. Roles cannot be self-modified.
          </span>
        </div>
      </div>
    </div>
  );
}
