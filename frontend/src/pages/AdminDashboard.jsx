import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, KeyRound, ShieldAlert, Users } from "lucide-react";
import { auditService } from "../services/auditService";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { AuditActionBadge, OutcomeBadge, StatusBadge } from "../components/common/Badges";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { extractErrorMessage, formatDateTime } from "../utils/format";

export function AdminDashboard() {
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
      const [userList, auditData] = await Promise.all([
        auditService.adminListUsers(),
        auditService.adminAudit({ limit: 100 }),
      ]);
      setUsers(userList);
      setEvents(auditData?.events || []);
      setVerification(auditData?.verification || null);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load administrator console."));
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
      await auditService.adminUpdateUserStatus(toggleTarget.id, nextActive);
      toast.success(`${toggleTarget.email} is now ${nextActive ? "active" : "disabled"}.`);
      setToggleTarget(null);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to update user status."));
    } finally {
      setUpdating(false);
    }
  };

  const handleCheckpoint = async () => {
    try {
      const cp = await auditService.createCheckpoint();
      toast.success(`Signed checkpoint #${cp?.sequence_number} created.`);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Could not create signed checkpoint."));
    }
  };

  if (loading) return <LoadingSkeleton rows={6} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Administrator Console"
        description="Manage user account status and monitor system-wide audit integrity. All actions are audited."
        actions={
          <Button onClick={handleCheckpoint}>
            <KeyRound className="w-4 h-4" />
            Create Signed Checkpoint
          </Button>
        }
      />

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {verification && (
        <div
          className={`rounded-2xl border p-4 flex items-center gap-3 text-sm ${
            verification.valid
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-[#FFF2F0] text-rose-900"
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
            — {verification.event_count} events, {verification.checkpoints_verified}/
            {verification.checkpoint_count} signed checkpoints verified.
          </div>
        </div>
      )}

      <section className="rounded-2xl border border-[#EBEBEB] bg-white overflow-hidden shadow-2xs">
        <div className="flex items-center gap-2 border-b border-[#EBEBEB] px-5 py-4">
          <Users className="w-4 h-4 text-[#525252]" />
          <h2 className="text-sm font-semibold text-[#171717]">User Accounts ({users.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#EBEBEB] text-sm">
            <thead className="bg-[#FAFAFA] text-left text-[11px] font-semibold uppercase tracking-wider text-[#737373]">
              <tr>
                <th className="px-5 py-3">Name</th>
                <th className="px-5 py-3">Email</th>
                <th className="px-5 py-3">Role</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Last Login</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F2F2]">
              {users.map((u) => {
                const isSelf = u.id === currentUser?.id;
                return (
                  <tr key={u.id} className="hover:bg-[#FAFAFA]">
                    <td className="px-5 py-3 font-medium text-[#171717]">{u.name}</td>
                    <td className="px-5 py-3 text-[#525252]">{u.email}</td>
                    <td className="px-5 py-3 text-xs font-semibold text-[#171717]">{u.role}</td>
                    <td className="px-5 py-3">
                      <StatusBadge status={u.is_active} />
                    </td>
                    <td className="px-5 py-3 text-xs text-[#6B7280]">{formatDateTime(u.last_login_at)}</td>
                    <td className="px-5 py-3 text-right">
                      {isSelf ? (
                        <span className="text-xs text-[#9CA3AF]">Current Admin</span>
                      ) : (
                        <Button
                          variant={u.is_active ? "dangerSoft" : "soft"}
                          size="sm"
                          onClick={() => setToggleTarget(u)}
                        >
                          {u.is_active ? "Disable" : "Activate"}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-[#EBEBEB] bg-white overflow-hidden shadow-2xs">
        <div className="border-b border-[#EBEBEB] px-5 py-4">
          <h2 className="text-sm font-semibold text-[#171717]">Global Audit Events (Latest 100)</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#EBEBEB] text-sm">
            <thead className="bg-[#FAFAFA] text-left text-[11px] font-semibold uppercase tracking-wider text-[#737373]">
              <tr>
                <th className="px-4 py-3">Seq</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Document</th>
                <th className="px-4 py-3">Outcome</th>
                <th className="px-4 py-3">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F2F2]">
              {events.map((ev) => (
                <tr key={ev.id} className="hover:bg-[#FAFAFA]">
                  <td className="px-4 py-3 font-mono text-xs text-[#737373]">#{ev.sequence_number}</td>
                  <td className="px-4 py-3">
                    <AuditActionBadge action={ev.action} outcome={ev.outcome} metadata={ev.metadata} />
                  </td>
                  <td className="px-4 py-3 text-xs text-[#525252]">{ev.actor_email || ev.actor_id || "—"}</td>
                  <td className="px-4 py-3 text-xs text-[#171717]">{ev.document_filename || "—"}</td>
                  <td className="px-4 py-3">
                    <OutcomeBadge outcome={ev.outcome} />
                  </td>
                  <td className="px-4 py-3 text-xs text-[#6B7280] whitespace-nowrap">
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
