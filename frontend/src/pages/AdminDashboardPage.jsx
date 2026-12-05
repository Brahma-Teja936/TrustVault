import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, KeyRound, ShieldAlert, Users } from "lucide-react";
import { adminApi, auditApi } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { OutcomeBadge, StatusBadge } from "../components/Badges";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { extractErrorMessage, formatDateTime } from "../utils/format";

export function AdminDashboardPage() {
  const { user: currentUser } = useAuth();
  const toast = useToast();

  const [users, setUsers] = useState([]);
  const [events, setEvents] = useState([]);
  const [verification, setVerification] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toggleTarget, setToggleTarget] = useState(null);
  const [updating, setUpdating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [uRes, aRes] = await Promise.all([adminApi.listUsers(), adminApi.getAudit({ limit: 100 })]);
      setUsers(uRes.data?.users || []);
      setEvents(aRes.data?.events || []);
      setVerification(aRes.data?.verification || null);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load administrator dashboard."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const confirmToggleUser = async () => {
    if (!toggleTarget) return;
    setUpdating(true);
    const nextActive = !toggleTarget.is_active;
    try {
      await adminApi.updateUserStatus(toggleTarget.id, nextActive);
      toast.success(`${toggleTarget.email} is now ${nextActive ? "active" : "disabled"}.`);
      setToggleTarget(null);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to update user status."));
    } finally {
      setUpdating(false);
    }
  };

  const handleCreateCheckpoint = async () => {
    try {
      const res = await auditApi.createCheckpoint();
      toast.success(`Signed checkpoint #${res.data?.checkpoint?.sequence_number} created.`);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Could not create checkpoint."));
    }
  };

  if (loading) return <LoadingSpinner label="Loading administrator console..." />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Administrator Dashboard</h1>
          <p className="text-sm text-slate-500 mt-1">
            Manage user account status and monitor system-wide audit integrity. All actions are audited.
          </p>
        </div>
        <button
          type="button"
          onClick={handleCreateCheckpoint}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 shrink-0"
        >
          <KeyRound className="w-4 h-4" />
          Create Signed Checkpoint
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {verification && (
        <div
          className={`rounded-xl border p-4 flex items-center gap-3 text-sm ${
            verification.valid
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {verification.valid ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-rose-700 shrink-0" />
          )}
          <div>
            <span className="font-semibold">
              {verification.valid ? "Audit Integrity Valid" : "Audit Integrity Failure"}
            </span>{" "}
            — {verification.event_count} events, {verification.checkpoints_verified}/{verification.checkpoint_count}{" "}
            signed checkpoints verified.
          </div>
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-4">
          <Users className="w-4 h-4 text-slate-600" />
          <h2 className="text-base font-semibold text-slate-900">User Accounts ({users.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Name</th>
                <th className="px-5 py-3">Email</th>
                <th className="px-5 py-3">Role</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Last Login</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {users.map((u) => {
                const isSelf = u.id === currentUser?.id;
                return (
                  <tr key={u.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3 font-medium text-slate-900">{u.name}</td>
                    <td className="px-5 py-3 text-slate-600">{u.email}</td>
                    <td className="px-5 py-3 text-xs font-semibold text-slate-700">{u.role}</td>
                    <td className="px-5 py-3">
                      <StatusBadge status={u.is_active} />
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-500">{formatDateTime(u.last_login_at)}</td>
                    <td className="px-5 py-3 text-right">
                      {isSelf ? (
                        <span className="text-xs text-slate-400">Current Admin</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setToggleTarget(u)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-medium border ${
                            u.is_active
                              ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                              : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                          }`}
                        >
                          {u.is_active ? "Disable" : "Activate"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Global Audit Events (Latest 100)</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Seq</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Document</th>
                <th className="px-4 py-3">Outcome</th>
                <th className="px-4 py-3">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {events.map((ev) => (
                <tr key={ev.id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-mono text-xs text-slate-500">#{ev.sequence_number}</td>
                  <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900">{ev.action}</td>
                  <td className="px-4 py-3 text-slate-600">{ev.actor_email || ev.actor_id || "—"}</td>
                  <td className="px-4 py-3 text-slate-700">{ev.document_filename || "—"}</td>
                  <td className="px-4 py-3">
                    <OutcomeBadge outcome={ev.outcome} />
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                    {formatDateTime(ev.timestamp)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        title={toggleTarget?.is_active ? "Disable user account?" : "Activate user account?"}
        message={
          toggleTarget?.is_active
            ? `Disabling ${toggleTarget?.email} immediately invalidates their active session and blocks logins.`
            : `Re-enabling ${toggleTarget?.email} allows them to sign in again.`
        }
        confirmLabel={toggleTarget?.is_active ? "Disable account" : "Activate account"}
        confirmVariant={toggleTarget?.is_active ? "danger" : "primary"}
        loading={updating}
        onConfirm={confirmToggleUser}
        onCancel={() => setToggleTarget(null)}
      />
    </div>
  );
}
