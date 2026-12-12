import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Eye, FileText, Flag, ShieldAlert, ShieldBan, Users, XCircle } from "lucide-react";
import { spamService } from "../services/spamService";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { Modal } from "../components/common/Modal";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { StatusBadge } from "../components/common/Badges";
import { FormTextarea } from "../components/common/FormControls";
import { extractErrorMessage, formatBytes, formatDateTime } from "../utils/format";

export function AdminSpamReports() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [viewReport, setViewReport] = useState(null);
  const [reviewNote, setReviewNote] = useState("");
  const [suspendTarget, setSuspendTarget] = useState(null);
  const [acting, setActing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await spamService.adminGetSpamReports({ status: statusFilter });
      setData(res);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load Spam & Reports overview."));
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const handleAction = async (reportId, action, noteText = "") => {
    setActing(true);
    try {
      await spamService.adminReviewUserReport(reportId, { action, note: noteText });
      toast.success(
        action === "suspend_user"
          ? "Report reviewed and user account suspended."
          : action === "dismiss"
          ? "Report dismissed."
          : "Report marked as reviewed."
      );
      setViewReport(null);
      setSuspendTarget(null);
      setReviewNote("");
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Administrative action failed."));
    } finally {
      setActing(false);
    }
  };

  if (loading && !data) return <LoadingSkeleton rows={6} />;

  const summary = data?.summary || {};
  const reports = data?.reports || [];
  const freqAccounts = data?.frequently_reported_accounts || [];
  const recentDocs = data?.recently_reported_documents || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Spam & Reports"
        description="Review recipient spam flags and user safety reports. All administrative decisions are recorded in immutable audit logs without exposing private file contents."
      />

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Summary Statistics Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#737373]">Document Spam</p>
          <p className="text-2xl font-semibold text-[#171717] mt-1">
            {summary.total_document_spam_reports ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#737373]">User Reports</p>
          <p className="text-2xl font-semibold text-[#171717] mt-1">
            {summary.total_user_reports ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#737373]">Pending</p>
          <p className="text-2xl font-semibold text-[#171717] mt-1">
            {summary.pending_reports ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-4">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#737373]">Reviewed</p>
          <p className="text-2xl font-semibold text-[#171717] mt-1">
            {summary.reviewed_reports ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-4 col-span-2 md:col-span-1">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#737373]">Dismissed</p>
          <p className="text-2xl font-semibold text-[#171717] mt-1">
            {summary.dismissed_reports ?? 0}
          </p>
        </div>
      </div>

      {/* User Reports Queue */}
      <section className="rounded-2xl border border-[#EBEBEB] bg-white overflow-hidden shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EBEBEB] px-5 py-4">
          <div className="flex items-center gap-2">
            <Flag className="w-4 h-4 text-[#525252]" />
            <h2 className="text-sm font-semibold text-[#171717]">User Reports ({reports.length})</h2>
          </div>

          <div className="flex items-center gap-1.5">
            {["ALL", "pending", "reviewed", "dismissed"].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize transition-colors cursor-pointer ${
                  statusFilter === st
                    ? "bg-[#171717] text-white"
                    : "bg-[#F5F5F5] text-[#525252] hover:text-[#171717]"
                }`}
              >
                {st === "ALL" ? "All" : st}
              </button>
            ))}
          </div>
        </div>

        {reports.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#6B7280]">No user reports match this status filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#EBEBEB] text-sm">
              <thead className="bg-[#FAFAFA] text-left text-[11px] font-semibold uppercase tracking-wider text-[#737373]">
                <tr>
                  <th className="px-4 py-3">Report ID</th>
                  <th className="px-4 py-3">Reporter</th>
                  <th className="px-4 py-3">Reported User</th>
                  <th className="px-4 py-3">Category &amp; Document</th>
                  <th className="px-4 py-3">Submitted</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F2F2]">
                {reports.map((rep) => (
                  <tr key={rep.id} className="hover:bg-[#FAFAFA]">
                    <td className="px-4 py-3 font-mono text-xs text-[#737373]">{rep.id.slice(0, 8)}</td>
                    <td className="px-4 py-3 text-xs">
                      <p className="font-medium text-[#171717]">{rep.reporter?.name || "User"}</p>
                      <p className="text-[#6B7280]">{rep.reporter?.email}</p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-[#171717]">{rep.reported_user?.name || "User"}</span>
                        {rep.reported_user && (
                          <StatusBadge status={rep.reported_user.is_active ? "ACTIVE" : "DISABLED"} />
                        )}
                      </div>
                      <p className="text-[#6B7280]">{rep.reported_user?.email}</p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <p className="font-medium text-[#171717]">{rep.reason}</p>
                      {rep.document && (
                        <p className="text-[#6B7280] truncate max-w-[200px]">Doc: {rep.document.name}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#6B7280] whitespace-nowrap">
                      {formatDateTime(rep.created_at)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center rounded-full border border-[#EBEBEB] bg-[#FAFAFA] px-2.5 py-0.5 text-[11px] font-medium uppercase text-[#525252]">
                        {rep.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setReviewNote(rep.resolution_note || "");
                            setViewReport(rep);
                          }}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View Report
                        </Button>
                        {rep.status === "pending" && (
                          <>
                            <Button
                              variant="soft"
                              size="sm"
                              disabled={acting}
                              onClick={() => handleAction(rep.id, "review")}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Review
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={acting}
                              onClick={() => handleAction(rep.id, "dismiss")}
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Dismiss
                            </Button>
                          </>
                        )}
                        {rep.reported_user?.is_active && rep.reported_user?.role !== "ADMIN" && (
                          <Button
                            variant="dangerSoft"
                            size="sm"
                            disabled={acting}
                            onClick={() => setSuspendTarget(rep)}
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            Suspend
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Frequently Reported Accounts & Recently Reported Document Metadata */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="rounded-2xl border border-[#EBEBEB] bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#525252]" />
            <h2 className="text-sm font-semibold text-[#171717]">
              Frequently Reported Accounts ({freqAccounts.length})
            </h2>
          </div>
          {freqAccounts.length === 0 ? (
            <p className="text-xs text-[#6B7280]">No reported accounts recorded yet.</p>
          ) : (
            <div className="divide-y divide-[#F2F2F2]">
              {freqAccounts.slice(0, 8).map((acct) => (
                <div key={acct.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#171717] truncate">
                      {acct.name} ({acct.email})
                    </p>
                    <p className="text-[11px] text-[#6B7280]">
                      User reports: {acct.user_report_count} · Document spam flags: {acct.document_spam_count}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="rounded-md bg-[#FFF2F0] border border-rose-200 px-2 py-0.5 text-xs font-semibold text-rose-700">
                      {acct.total_reports}
                    </span>
                    <StatusBadge status={acct.is_active ? "ACTIVE" : "DISABLED"} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-[#EBEBEB] bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#525252]" />
            <h2 className="text-sm font-semibold text-[#171717]">
              Recently Reported Documents Metadata ({recentDocs.length})
            </h2>
          </div>
          {recentDocs.length === 0 ? (
            <p className="text-xs text-[#6B7280]">No documents have been marked as spam yet.</p>
          ) : (
            <div className="divide-y divide-[#F2F2F2]">
              {recentDocs.slice(0, 8).map((d) => (
                <div key={d.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#171717] truncate">
                      {d.document_name}{" "}
                      <span className="font-normal text-[#737373]">({formatBytes(d.file_size)})</span>
                    </p>
                    <p className="text-[11px] text-[#6B7280] truncate">
                      Owner: {d.owner?.email} · Reported by: {d.reporter?.email} · {d.reason}
                    </p>
                  </div>
                  <span className="text-[11px] text-[#737373] shrink-0">{formatDateTime(d.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Report Detail Inspection Modal */}
      <Modal
        open={Boolean(viewReport)}
        title={`Report #${viewReport?.id?.slice(0, 8) || ""}`}
        onClose={() => !acting && setViewReport(null)}
      >
        {viewReport && (
          <div className="space-y-4">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-4">
              <div>
                <dt className="text-[#737373]">Reporter</dt>
                <dd className="font-medium text-[#171717] mt-0.5">
                  {viewReport.reporter?.name} ({viewReport.reporter?.email})
                </dd>
              </div>
              <div>
                <dt className="text-[#737373]">Reported Account</dt>
                <dd className="font-medium text-[#171717] mt-0.5">
                  {viewReport.reported_user?.name} ({viewReport.reported_user?.email})
                </dd>
              </div>
              <div>
                <dt className="text-[#737373]">Category</dt>
                <dd className="font-medium text-[#171717] mt-0.5">{viewReport.reason}</dd>
              </div>
              <div>
                <dt className="text-[#737373]">Submission Date</dt>
                <dd className="font-medium text-[#171717] mt-0.5">{formatDateTime(viewReport.created_at)}</dd>
              </div>
              {viewReport.document && (
                <div className="sm:col-span-2">
                  <dt className="text-[#737373]">Referenced Document (Metadata Only)</dt>
                  <dd className="font-medium text-[#171717] mt-0.5">
                    {viewReport.document.name} · {formatBytes(viewReport.document.file_size)}
                  </dd>
                </div>
              )}
              <div className="sm:col-span-2">
                <dt className="text-[#737373]">Description</dt>
                <dd className="text-[#171717] mt-0.5 whitespace-pre-wrap">
                  {viewReport.description || "(No additional description provided)"}
                </dd>
              </div>
            </dl>

            <FormTextarea
              id="admin-review-note"
              label="Administrator review note (optional)"
              rows={2}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder="Document review rationale..."
            />

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button variant="outline" size="sm" disabled={acting} onClick={() => setViewReport(null)}>
                Close
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={acting}
                onClick={() => handleAction(viewReport.id, "dismiss", reviewNote)}
              >
                Dismiss Report
              </Button>
              <Button
                variant="soft"
                size="sm"
                disabled={acting}
                onClick={() => handleAction(viewReport.id, "review", reviewNote)}
              >
                Mark as Reviewed
              </Button>
              {viewReport.reported_user?.is_active && viewReport.reported_user?.role !== "ADMIN" && (
                <Button
                  variant="danger"
                  size="sm"
                  disabled={acting}
                  onClick={() => handleAction(viewReport.id, "suspend_user", reviewNote)}
                >
                  <ShieldBan className="w-3.5 h-3.5" />
                  Suspend Account
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(suspendTarget)}
        title="Suspend Reported Account?"
        message={`Suspending ${suspendTarget?.reported_user?.email} immediately revokes their active sessions and prevents sign-in. This decision is recorded in immutable audit logs.`}
        confirmLabel="Suspend Account"
        confirmVariant="danger"
        loading={acting}
        onCancel={() => !acting && setSuspendTarget(null)}
        onConfirm={() => handleAction(suspendTarget.id, "suspend_user")}
      />
    </div>
  );
}
