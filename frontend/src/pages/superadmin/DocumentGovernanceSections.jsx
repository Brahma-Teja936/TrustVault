import { useCallback, useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Flag,
  HardDrive,
  RefreshCw,
  Share2,
  ShieldBan,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { superAdminService } from "../../services/superAdminService";
import { useToast } from "../../context/ToastContext";
import { PageHeader } from "../../components/common/PageHeader";
import { SuperAdminKpiCard as StatCard } from "./SuperAdminKpiCard";
import { Button } from "../../components/common/Button";
import { LoadingSkeleton } from "../../components/common/LoadingSkeleton";
import { EmptyState } from "../../components/common/EmptyState";
import { Modal } from "../../components/common/Modal";
import { extractErrorMessage, formatBytes, formatDateTime } from "../../utils/format";

// Section 6: Document Statistics (Privacy-Preserving Metadata Only)
export function SuperAdminDocStats() {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.getDocumentStatistics();
      setStats(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={6} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Document Statistics"
        subtitle="Aggregate file counts, GridFS storage footprint, file types, and per-owner quotas without reading private files."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      <div className="flex items-start gap-3 rounded-xl border border-[#B6D4EF] bg-[#F0F6FB] p-3.5 text-xs text-sky-900">
        <ShieldCheck className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
        <span>
          Privacy Guarantee Active: Document binary streams and previews are strictly blocked for Super Admin. Only aggregate file metadata and size statistics are displayed.
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Active Documents"
          value={stats?.total_uploaded_documents ?? 0}
          icon={FileText}
          tone="blue"
        />
        <StatCard
          label="GridFS Storage Occupied"
          value={stats?.gridfs_storage_formatted || "0 B"}
          icon={HardDrive}
          tone="amber"
        />
        <StatCard
          label="Soft-Deleted Documents"
          value={stats?.trashed_documents ?? 0}
          icon={FileText}
          tone="rose"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#171717] mb-3">Documents by File Type</h2>
          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats?.by_type || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EBEBEB" />
                <XAxis dataKey="type" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="count" name="Files" fill="#2563EB" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-[#EBEBEB] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#171717] mb-3">Top Owners by Storage Volume</h2>
          <div className="space-y-2 max-h-[240px] overflow-y-auto">
            {(stats?.documents_by_owner || []).map((row, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between rounded-lg border border-[#F0F0F0] bg-[#FAFAFA] px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#171717] truncate">{row.owner_name}</p>
                  <p className="text-[11px] text-[#737373] truncate">{row.owner_email}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-semibold text-[#171717]">{row.document_count} files</p>
                  <p className="text-[11px] text-[#737373]">{formatBytes(row.total_bytes || 0)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// Section 7: Sharing Activity Overview
export function SuperAdminSharingOverview() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.getSharingOverview();
      setData(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={6} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sharing Activity Overview"
        subtitle="System-wide permission distribution (VIEW vs DOWNLOAD), active shares, and revocations."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <StatCard label="Total Shares Created" value={data?.total_shares ?? 0} icon={Share2} tone="blue" />
        <StatCard label="Active Shares" value={data?.active_shares ?? 0} icon={CheckCircle2} tone="amber" />
        <StatCard
          label="VIEW Permissions"
          value={data?.view_permissions ?? 0}
          icon={FileText}
          hint={`${data?.download_permissions ?? 0} DOWNLOAD`}
          tone="pink"
        />
        <StatCard label="Revoked Shares" value={data?.revoked_shares ?? 0} icon={XCircle} tone="rose" />
      </div>

      <div className="rounded-xl border border-[#EBEBEB] bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#EBEBEB]">
          <h2 className="text-sm font-semibold text-[#171717]">Recent Sharing Metadata Log</h2>
        </div>
        {(data?.recent_events || []).length === 0 ? (
          <EmptyState icon={Share2} title="No sharing records yet" description="No sharing activity has occurred." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAFAFA] border-b border-[#EBEBEB] text-[11px] uppercase text-[#737373]">
                <tr>
                  <th className="px-4 py-3">Document Name</th>
                  <th className="px-4 py-3">Sender</th>
                  <th className="px-4 py-3">Recipient</th>
                  <th className="px-4 py-3">Permission</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {data.recent_events.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 font-medium text-[#171717]">{s.document_name}</td>
                    <td className="px-4 py-3 text-[#525252]">{s.sender_email}</td>
                    <td className="px-4 py-3 text-[#525252]">{s.recipient_email}</td>
                    <td className="px-4 py-3 font-semibold text-[#2563EB]">{s.permission}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          s.status === "ACTIVE"
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-rose-50 text-rose-700 border border-rose-200"
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#737373]">{formatDateTime(s.created_at)}</td>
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

// Section 8: Reported Content & Spam Management
export function SuperAdminReports() {
  const toast = useToast();
  const [reports, setReports] = useState([]);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [modalState, setModalState] = useState(null); // { report, decision }
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await superAdminService.listReports(
        statusFilter === "ALL" ? {} : { status: statusFilter }
      );
      setReports(list);
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to load spam & user reports."));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const submitDecision = async (e) => {
    e.preventDefault();
    if (!modalState) return;
    if (modalState.decision === "suspend_reported_user" && note.trim().length < 4) {
      toast.error("Provide a detailed suspension reason (min 4 characters).");
      return;
    }
    setSubmitting(true);
    try {
      await superAdminService.actOnReport(modalState.report.id, {
        decision: modalState.decision,
        admin_notes: note.trim(),
      });
      toast.success("Report action recorded in audit history.");
      setModalState(null);
      setNote("");
      load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to apply report decision."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Spam & Reported Content Moderation"
        subtitle="Review recipient spam flags and reported sender accounts. Suspend repeat offenders or escalate to Security Incidents."
        actions={
          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#171717]"
            >
              <option value="ALL">All Reports</option>
              <option value="pending">Pending</option>
              <option value="reviewed">Reviewed</option>
              <option value="dismissed">Dismissed</option>
              <option value="escalated">Escalated</option>
              <option value="action_taken">Suspended</option>
            </select>
            <Button variant="secondary" onClick={load}>
              <RefreshCw className="w-4 h-4" />
              Refresh
            </Button>
          </div>
        }
      />

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : reports.length === 0 ? (
        <EmptyState icon={Flag} title="No reports in queue" description="All spam and abuse reports are cleared." />
      ) : (
        <div className="space-y-3">
          {reports.map((r) => (
            <div key={r.id} className="rounded-xl border border-[#EBEBEB] bg-white p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[#171717]">
                      {r.document_name || "Reported Sender"}
                    </span>
                    <span className="rounded-full bg-[#F5F7FA] border border-[#E5E7EB] px-2.5 py-0.5 text-[11px] font-medium capitalize text-[#525252]">
                      {r.status}
                    </span>
                  </div>
                  <p className="text-xs text-[#737373] mt-1">
                    Reported User: <strong className="text-[#171717]">{r.reported_user_email}</strong> · Reported By:{" "}
                    {r.reported_by_email} · {formatDateTime(r.created_at)}
                  </p>
                </div>

                {r.status === "pending" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setModalState({ report: r, decision: "mark_reviewed" });
                        setNote("");
                      }}
                    >
                      Mark Reviewed
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setModalState({ report: r, decision: "dismiss_report" });
                        setNote("");
                      }}
                    >
                      Dismiss
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setModalState({ report: r, decision: "escalate_incident" });
                        setNote("");
                      }}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                      Escalate Incident
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setModalState({ report: r, decision: "suspend_reported_user" });
                        setNote("");
                      }}
                    >
                      <ShieldBan className="w-3.5 h-3.5" />
                      Suspend Sender
                    </Button>
                  </div>
                )}
              </div>

              <div className="rounded-lg bg-[#FAFAFA] border border-[#F0F0F0] px-3.5 py-2.5 text-xs text-[#525252]">
                <strong className="text-[#171717]">Reason:</strong> {r.reason}
                {r.admin_notes && (
                  <p className="mt-1 text-[#737373]">
                    <strong>Admin Note:</strong> {r.admin_notes}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(modalState)}
        onClose={() => !submitting && setModalState(null)}
        title="Confirm Report Governance Action"
      >
        <form onSubmit={submitDecision} className="space-y-4">
          <p className="text-xs text-[#525252]">
            Action: <strong className="text-[#171717] uppercase">{modalState?.decision?.replace(/_/g, " ")}</strong>
          </p>
          <div>
            <label className="block text-xs font-medium text-[#171717] mb-1.5">
              Administrative Notes {modalState?.decision === "suspend_reported_user" ? "(Required)" : "(Optional)"}
            </label>
            <textarea
              rows={3}
              required={modalState?.decision === "suspend_reported_user"}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Document review findings or suspension basis..."
              className="w-full rounded-xl border border-[#D4D4D4] px-3 py-2 text-xs text-[#171717] focus:border-[#2563EB] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalState(null)} disabled={submitting}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={modalState?.decision === "suspend_reported_user" ? "danger" : "primary"}
              disabled={submitting}
            >
              {submitting ? "Submitting..." : "Confirm Decision"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
