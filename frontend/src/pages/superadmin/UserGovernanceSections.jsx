import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  RefreshCw,
  RotateCcw,
  ShieldBan,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from "lucide-react";
import { superAdminService } from "../../services/superAdminService";
import { useToast } from "../../context/ToastContext";
import { PageHeader } from "../../components/common/PageHeader";
import { SuperAdminKpiCard as StatCard } from "./SuperAdminKpiCard";
import { Button } from "../../components/common/Button";
import { SearchFilterBar } from "../../components/common/SearchFilterBar";
import { LoadingSkeleton } from "../../components/common/LoadingSkeleton";
import { EmptyState } from "../../components/common/EmptyState";
import { Modal } from "../../components/common/Modal";
import { extractErrorMessage, formatBytes, formatDateTime } from "../../utils/format";

function UserInspectionModal({ userId, open, onClose }) {
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !userId) return;
    let active = true;
    setLoading(true);
    superAdminService
      .getUserDetails(userId)
      .then((res) => {
        if (active) setDetails(res);
      })
      .catch(() => {
        if (active) setDetails(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, userId]);

  return (
    <Modal open={open} onClose={onClose} title="User Account Inspection (Metadata Only)" maxWidth="max-w-2xl">
      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : !details ? (
        <p className="text-xs text-[#737373]">Unable to load account details.</p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-4 text-xs">
            <div>
              <p className="text-[#737373]">Name</p>
              <p className="font-semibold text-[#171717] mt-0.5">{details.name}</p>
            </div>
            <div>
              <p className="text-[#737373]">Email</p>
              <p className="font-semibold text-[#171717] mt-0.5 break-all">{details.email}</p>
            </div>
            <div>
              <p className="text-[#737373]">Role &amp; Status</p>
              <p className="font-semibold text-[#171717] mt-0.5">
                {details.role} · {details.account_status || (details.is_active ? "active" : "suspended")}
              </p>
            </div>
            <div>
              <p className="text-[#737373]">Uploaded Docs</p>
              <p className="font-semibold text-[#171717] mt-0.5">{details.document_count ?? 0}</p>
            </div>
            <div>
              <p className="text-[#737373]">Shares Granted</p>
              <p className="font-semibold text-[#171717] mt-0.5">{details.shares_sent_count ?? 0}</p>
            </div>
            <div>
              <p className="text-[#737373]">Security Questions</p>
              <p className="font-semibold text-[#171717] mt-0.5">
                {details.security_questions_configured ? "Configured" : "Not Set"}
              </p>
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#737373] mb-2">
              Status Transition History
            </h3>
            {(details.status_history || []).length === 0 ? (
              <p className="text-xs text-[#737373]">No status changes recorded.</p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {details.status_history.map((h, i) => (
                  <div key={i} className="rounded-lg border border-[#EBEBEB] px-3 py-2 text-xs flex justify-between gap-2">
                    <span>
                      <strong>{h.new_status}</strong> — {h.reason || "No reason recorded"}
                    </span>
                    <span className="text-[#737373] shrink-0">{formatDateTime(h.changed_at)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#737373] mb-2">
              Recent Activity Summary
            </h3>
            <div className="space-y-1 max-h-44 overflow-y-auto">
              {(details.recent_activity || []).map((ev, i) => (
                <div key={i} className="flex items-center justify-between border-b border-[#F5F5F5] py-1.5 text-xs">
                  <span className="font-medium text-[#171717]">{ev.action}</span>
                  <span className="text-[#737373]">{ev.outcome} · {formatDateTime(ev.timestamp)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

// Section 3: User Management
export function SuperAdminUsers() {
  const [users, setUsers] = useState([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [inspectId, setInspectId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await superAdminService.listUsers({ q: search.trim(), status: statusFilter });
      setUsers(list);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load user directory."));
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="User Management"
        subtitle="Inspect registered user accounts, storage footprints, sharing counts, and verification status."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      <SearchFilterBar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search users by name or email..."
        filters={[
          {
            key: "status",
            label: "Account status",
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: "ALL", label: "All accounts" },
              { value: "ACTIVE", label: "Active" },
              { value: "SUSPENDED", label: "Suspended" },
              { value: "PENDING_DELETION", label: "Pending deletion" },
            ],
          },
        ]}
      />

      {error && (
        <div className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : users.length === 0 ? (
        <EmptyState icon={Users} title="No matching users" description="Adjust filters or search terms." />
      ) : (
        <div className="rounded-xl border border-[#EBEBEB] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAFAFA] border-b border-[#EBEBEB] text-[11px] uppercase text-[#737373]">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Docs / Shares</th>
                  <th className="px-4 py-3">Reports</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-[#FAFAFA]">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#171717]">{u.name}</p>
                      <p className="text-[11px] text-[#737373]">{u.email}</p>
                    </td>
                    <td className="px-4 py-3 font-medium text-[#525252]">{u.role}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          u.account_status === "pending_deletion"
                            ? "bg-amber-50 text-amber-800 border border-amber-200"
                            : u.is_active
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-rose-50 text-rose-700 border border-rose-200"
                        }`}
                      >
                        {u.account_status === "pending_deletion"
                          ? "Pending Deletion"
                          : u.is_active
                            ? "Active"
                            : "Suspended"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#525252]">
                      {u.document_count ?? 0} docs · {u.share_count ?? 0} shares
                    </td>
                    <td className="px-4 py-3 text-[#525252]">{u.report_count ?? 0}</td>
                    <td className="px-4 py-3 text-[#737373]">{formatDateTime(u.created_at)}</td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="secondary" onClick={() => setInspectId(u.id)}>
                        <Eye className="w-3.5 h-3.5" />
                        Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <UserInspectionModal userId={inspectId} open={Boolean(inspectId)} onClose={() => setInspectId(null)} />
    </div>
  );
}

// Section 4: Account Status Management
export function SuperAdminAccountStatus() {
  const toast = useToast();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [targetUser, setTargetUser] = useState(null);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await superAdminService.listUsers();
      setUsers(list.filter((u) => u.role !== "super_admin"));
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to load accounts."));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const submitStatusChange = async (e) => {
    e.preventDefault();
    if (!targetUser) return;
    if (reason.trim().length < 4) {
      toast.error("Please enter a governance reason (min 4 characters).");
      return;
    }
    setSubmitting(true);
    try {
      await superAdminService.updateUserStatus(targetUser.id, !targetUser.is_active, reason.trim());
      toast.success(
        targetUser.is_active
          ? `${targetUser.email} suspended and active sessions invalidated.`
          : `${targetUser.email} reactivated.`
      );
      setTargetUser(null);
      setReason("");
      load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to update account status."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Account Status Management"
        subtitle="Suspend abusive accounts (immediately invalidating sessions) or reactivate accounts with full audit accountability."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : (
        <div className="rounded-xl border border-[#EBEBEB] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAFAFA] border-b border-[#EBEBEB] text-[11px] uppercase text-[#737373]">
                <tr>
                  <th className="px-4 py-3">Account</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Reports Filed Against</th>
                  <th className="px-4 py-3 text-right">Governance Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#171717]">{u.name}</p>
                      <p className="text-[11px] text-[#737373]">{u.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          u.is_active
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-rose-50 text-rose-700 border border-rose-200"
                        }`}
                      >
                        {u.is_active ? <CheckCircle2 className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
                        {u.is_active ? "Active" : "Suspended"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#525252]">{u.report_count ?? 0}</td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant={u.is_active ? "danger" : "primary"}
                        onClick={() => {
                          setTargetUser(u);
                          setReason("");
                        }}
                      >
                        {u.is_active ? (
                          <>
                            <ShieldBan className="w-3.5 h-3.5" />
                            Suspend
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            Reactivate
                          </>
                        )}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={Boolean(targetUser)}
        onClose={() => !submitting && setTargetUser(null)}
        title={targetUser?.is_active ? "Suspend User Account" : "Reactivate User Account"}
      >
        <form onSubmit={submitStatusChange} className="space-y-4">
          <p className="text-xs text-[#525252]">
            Target account: <strong className="text-[#171717]">{targetUser?.email}</strong>.{" "}
            {targetUser?.is_active
              ? "Suspending immediately blocks login and destroys active server sessions."
              : "Reactivating restores workspace access."}
          </p>
          <div>
            <label className="block text-xs font-medium text-[#171717] mb-1.5">
              Mandatory Administrative Reason
            </label>
            <textarea
              rows={3}
              required
              minLength={4}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Document the verified policy reason for audit history..."
              className="w-full rounded-xl border border-[#D4D4D4] px-3 py-2 text-xs text-[#171717] focus:border-[#2563EB] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setTargetUser(null)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" variant={targetUser?.is_active ? "danger" : "primary"} disabled={submitting}>
              {submitting ? "Updating..." : "Confirm & Record Audit"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// Section 5: Account Recovery Monitoring
export function SuperAdminRecovery() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.getAccountRecoveryMonitoring();
      setData(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Account Recovery Monitoring"
        subtitle="Track soft-deleted accounts inside their 30-day recovery window and recovery attempt outcomes."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Pending Recovery Window"
          value={(data?.deleted_users || []).length}
          icon={RotateCcw}
          tone="blue"
        />
        <StatCard
          label="Accounts Restored"
          value={data?.recovery_outcomes?.restored || 0}
          icon={ShieldCheck}
          tone="amber"
        />
        <StatCard
          label="Recovery Attempts Denied/Failed"
          value={data?.recovery_outcomes?.failed_attempts || 0}
          icon={AlertCircle}
          tone="rose"
        />
      </div>

      <div className="rounded-xl border border-[#EBEBEB] bg-white overflow-hidden">
        {(data?.deleted_users || []).length === 0 ? (
          <EmptyState
            icon={RotateCcw}
            title="No accounts awaiting recovery"
            description="No users are currently inside the 30-day soft-deletion grace period."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAFAFA] border-b border-[#EBEBEB] text-[11px] uppercase text-[#737373]">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Deleted At</th>
                  <th className="px-4 py-3">Purge Deadline</th>
                  <th className="px-4 py-3">Days Remaining</th>
                  <th className="px-4 py-3">Eligibility</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {data.deleted_users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#171717]">{u.name}</p>
                      <p className="text-[11px] text-[#737373]">{u.email}</p>
                    </td>
                    <td className="px-4 py-3 text-[#525252]">{formatDateTime(u.deleted_at)}</td>
                    <td className="px-4 py-3 text-[#525252]">{formatDateTime(u.recovery_deadline)}</td>
                    <td className="px-4 py-3 font-semibold text-[#171717]">{u.days_remaining}d</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          u.eligible
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-rose-50 text-rose-700 border border-rose-200"
                        }`}
                      >
                        {u.eligible ? "Eligible" : "Window Expired"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// Section 9: Deleted Accounts & Data Retention
export function SuperAdminDeletedRetention() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.getAccountRecoveryMonitoring();
      setData(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Deleted Accounts & Data Retention"
        subtitle="Review 30-day retention policy compliance, permanently purged account counts, and soft-deleted document backlog."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Retention Policy Window"
          value={`${data?.retention_policy_days ?? 30} Days`}
          icon={ShieldCheck}
          tone="blue"
        />
        <StatCard
          label="Soft-Deleted Documents"
          value={data?.trashed_documents_count ?? 0}
          icon={Trash2}
          tone="amber"
        />
        <StatCard
          label="Permanently Purged Accounts"
          value={data?.permanently_deleted_users_count ?? 0}
          icon={AlertCircle}
          tone="rose"
        />
      </div>

      <div className="rounded-xl border border-[#EBEBEB] bg-white p-5 space-y-3">
        <h2 className="text-sm font-semibold text-[#171717]">Retention Enforcement Policy</h2>
        <p className="text-xs text-[#525252] leading-relaxed">
          Soft-deleted user accounts remain recoverable for {data?.retention_policy_days ?? 30} days while preserving encrypted GridFS ownership metadata. Once expired or permanently deleted, document metadata and GridFS chunks are purged permanently while SHA-256 hash-chained audit records remain immutable.
        </p>
        <div className="text-xs text-[#737373]">
          Expired pending deletion accounts currently queued:{" "}
          <span className="font-semibold text-[#171717]">{data?.expired_pending_purge_count ?? 0}</span> · Trashed storage volume:{" "}
          <span className="font-semibold text-[#171717]">{formatBytes(data?.trashed_documents_bytes || 0)}</span>
        </div>
      </div>
    </div>
  );
}
