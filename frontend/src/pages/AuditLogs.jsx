import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CheckCircle2, History, RefreshCw, ShieldAlert } from "lucide-react";
import { auditService } from "../services/auditService";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { SearchFilterBar } from "../components/common/SearchFilterBar";
import { Pagination } from "../components/common/Pagination";
import { AuditActionBadge, OutcomeBadge } from "../components/common/Badges";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { extractErrorMessage, formatDateTime } from "../utils/format";

const PAGE_SIZE = 10;

export function AuditLogs() {
  const [searchParams, setSearchParams] = useSearchParams();
  const documentId = searchParams.get("documentId") || "";
  const toast = useToast();

  const [events, setEvents] = useState([]);
  const [verification, setVerification] = useState(null);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [actionFilter, setActionFilter] = useState("ALL");
  const [outcomeFilter, setOutcomeFilter] = useState("ALL");
  const [dateFilter, setDateFilter] = useState("ALL");
  const [userFilter, setUserFilter] = useState("ALL");
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = documentId
        ? await auditService.listForDocument(documentId, { limit: 250 })
        : await auditService.list({ limit: 250 });
      setEvents(list);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load audit logs."));
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  useEffect(() => {
    load();
  }, [load]);

  const uniqueUsers = useMemo(() => {
    const emails = new Set();
    events.forEach((e) => {
      if (e.actor_email) emails.add(e.actor_email);
    });
    return Array.from(emails).sort();
  }, [events]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    return events.filter((ev) => {
      if (q) {
        const hay = `${ev.event_id} ${ev.actor_email || ""} ${ev.document_filename || ""} ${ev.action}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (actionFilter !== "ALL" && ev.action !== actionFilter) return false;
      if (outcomeFilter !== "ALL" && ev.outcome !== outcomeFilter) return false;
      if (userFilter !== "ALL" && ev.actor_email !== userFilter) return false;
      if (dateFilter !== "ALL" && ev.timestamp) {
        const ageMs = now - new Date(ev.timestamp).getTime();
        if (dateFilter === "TODAY" && ageMs > 24 * 3600 * 1000) return false;
        if (dateFilter === "7D" && ageMs > 7 * 24 * 3600 * 1000) return false;
        if (dateFilter === "30D" && ageMs > 30 * 24 * 3600 * 1000) return false;
      }
      return true;
    });
  }, [events, search, actionFilter, outcomeFilter, userFilter, dateFilter]);

  const clearFilters = () => {
    setSearch("");
    setActionFilter("ALL");
    setOutcomeFilter("ALL");
    setDateFilter("ALL");
    setUserFilter("ALL");
    setPage(1);
  };

  const hasActiveFilters =
    Boolean(search.trim()) ||
    actionFilter !== "ALL" ||
    outcomeFilter !== "ALL" ||
    dateFilter !== "ALL" ||
    userFilter !== "ALL";

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleVerify = async () => {
    setVerifying(true);
    try {
      const report = await auditService.verify();
      setVerification(report);
      if (report?.valid) {
        toast.success(`Integrity verified (${report.event_count} events).`);
      } else {
        toast.error("Audit chain verification failed!");
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, "Integrity check failed."));
    } finally {
      setVerifying(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={6} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit Logs"
        description={
          documentId
            ? `Read-only tamper-evident log for document ${documentId}.`
            : "Read-only SHA-256 hash-chained audit trail of all authorized and denied actions."
        }
        actions={
          <>
            {hasActiveFilters && (
              <Button variant="outline" onClick={clearFilters}>
                Clear Filters
              </Button>
            )}
            {documentId && (
              <Button variant="outline" onClick={() => setSearchParams({})}>
                All Logs
              </Button>
            )}
            <Button onClick={handleVerify} disabled={verifying}>
              <RefreshCw className={`w-4 h-4 ${verifying ? "animate-spin" : ""}`} />
              {verifying ? "Verifying..." : "Verify Integrity"}
            </Button>
          </>
        }
      />

      {verification && (
        <div
          className={`rounded-2xl border p-4 flex items-start gap-3 text-sm ${
            verification.valid
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-[#FFF2F0] text-rose-900"
          }`}
        >
          {verification.valid ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
          )}
          <div>
            <p className="font-semibold">
              {verification.valid ? "Hash Chain & Checkpoints Verified" : "Integrity Anomaly Detected"}
            </p>
            <p className="text-xs mt-0.5 opacity-90">
              Events: {verification.event_count} · Signed checkpoints verified:{" "}
              {verification.checkpoints_verified}/{verification.checkpoint_count} · Head:{" "}
              <span className="font-mono">{verification.chain_head_hash?.slice(0, 16)}...</span>
            </p>
            {verification.errors?.length > 0 && (
              <ul className="mt-2 list-disc list-inside text-xs">
                {verification.errors.map((e, idx) => (
                  <li key={idx}>{e}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <SearchFilterBar
        searchValue={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search by event ID, user, document, or action..."
        filters={[
          {
            key: "date",
            label: "Date range",
            value: dateFilter,
            onChange: (v) => {
              setDateFilter(v);
              setPage(1);
            },
            options: [
              { value: "ALL", label: "All dates" },
              { value: "TODAY", label: "Last 24h" },
              { value: "7D", label: "Last 7 days" },
              { value: "30D", label: "Last 30 days" },
            ],
          },
          {
            key: "action",
            label: "Action filter",
            value: actionFilter,
            onChange: (v) => {
              setActionFilter(v);
              setPage(1);
            },
            options: [
              { value: "ALL", label: "All actions" },
              { value: "USER_REGISTERED", label: "User Registered" },
              { value: "USER_LOGIN", label: "User Login" },
              { value: "USER_LOGOUT", label: "User Logout" },
              { value: "LOGIN_FAILURE", label: "Login Failure" },
              { value: "DOCUMENT_UPLOADED", label: "Document Uploaded" },
              { value: "DOCUMENT_VIEWED", label: "Document Viewed" },
              { value: "DOCUMENT_DOWNLOADED", label: "Document Downloaded" },
              { value: "DOCUMENT_SHARED", label: "Document Shared" },
              { value: "BULK_DOCUMENT_SHARED", label: "Bulk Document Shared" },
              { value: "PERMISSION_CHANGED", label: "Permission Changed" },
              { value: "ACCESS_REVOKED", label: "Access Revoked" },
              { value: "BULK_ACCESS_REVOKED", label: "Bulk Access Revoked" },
              { value: "DOCUMENT_DELETED", label: "Document Deleted" },
              { value: "DOCUMENT_RESTORE", label: "Document Restored" },
              { value: "DOCUMENT_PERMANENTLY_DELETED", label: "Document Permanently Deleted" },
              { value: "DOCUMENT_FAVOURITED", label: "Document Favourited" },
              { value: "DOCUMENT_UNFAVOURITED", label: "Document Unfavourited" },
              { value: "ACCESS_DENIED", label: "Access Denied" },
              { value: "DOCUMENT_MARKED_SPAM", label: "Marked Spam" },
              { value: "DOCUMENT_RESTORED_FROM_SPAM", label: "Restored From Spam" },
              { value: "SPAM_ITEM_REMOVED", label: "Spam Removed" },
              { value: "USER_REPORTED", label: "User Reported" },
              { value: "USER_REPORT_REVIEWED", label: "User Report Reviewed" },
              { value: "USER_REPORT_DISMISSED", label: "User Report Dismissed" },
              { value: "REPORTED_ACCOUNT_SUSPENDED", label: "Reported Account Suspended" },
              { value: "USER_BLOCKED", label: "User Blocked" },
              { value: "USER_UNBLOCKED", label: "User Unblocked" },
              { value: "PROFILE_UPDATED", label: "Profile Updated" },
              { value: "ACCOUNT_DELETED", label: "Account Deleted" },
              { value: "ACCOUNT_RECOVERY_ATTEMPT", label: "Account Recovery Attempt" },
              { value: "ACCOUNT_RESTORED", label: "Account Restored" },
              { value: "ACCOUNT_PERMANENTLY_DELETED", label: "Account Permanently Deleted" },
              { value: "SECURITY_QUESTIONS_CONFIGURED", label: "Security Questions Set" },
              { value: "SECURITY_QUESTIONS_UPDATED", label: "Security Questions Updated" },
              { value: "PASSWORD_CHANGE_ATTEMPTED", label: "Password Change Attempt" },
              { value: "PASSWORD_CHANGED", label: "Password Changed" },
              { value: "PASSWORD_CHANGE_FAILED", label: "Password Change Failed" },
              { value: "PASSWORD_RESET_FAILED", label: "Password Reset Failed" },
              { value: "PASSWORD_RESET_COMPLETED", label: "Password Reset Completed" },
              { value: "PASSWORD_RECOVERY_LOCKED", label: "Password Recovery Locked" },
              { value: "AUDIT_LOG_VIEW", label: "Audit Log Viewed" },
              { value: "AUDIT_INTEGRITY_CHECK", label: "Audit Integrity Check" },
              { value: "ADMIN_ACTION", label: "Admin Action" },
              { value: "ADMIN_PROVISIONED", label: "Admin Provisioned" },
              { value: "ADMIN_AUTH_EMAIL_VERIFIED", label: "Admin Email Check" },
              { value: "ADMIN_AUTH_FAILURE", label: "Admin Auth Failed" },
              { value: "ADMIN_SQ_CONFIGURED", label: "Admin SQ Set" },
              { value: "ADMIN_SQ_VERIFIED", label: "Admin SQ Verified" },
              { value: "ADMIN_SQ_FAILURE", label: "Admin SQ Failed" },
              { value: "ADMIN_SQ_UPDATED", label: "Admin SQ Updated" },
              { value: "ADMIN_LOGIN", label: "Super Admin Login" },
              { value: "ADMIN_LOGOUT", label: "Super Admin Logout" },
              { value: "ADMIN_INCIDENT_CREATED", label: "Incident Created" },
              { value: "ADMIN_INCIDENT_UPDATED", label: "Incident Updated" },
              { value: "ADMIN_SETTINGS_UPDATED", label: "Settings Updated" },
              { value: "ADMIN_REPORT_ESCALATED", label: "Report Escalated" },
              { value: "DOCUMENT_LOCKED", label: "Document Locked" },
              { value: "DOCUMENT_UNLOCKED", label: "Document Unlocked" },
              { value: "DOCUMENT_PASSWORD_CREATED", label: "Doc Password Created" },
              { value: "DOCUMENT_PASSWORD_CHANGED", label: "Doc Password Changed" },
              { value: "DOCUMENT_PASSWORD_REMOVED", label: "Doc Password Removed" },
              { value: "DOCUMENT_PASSWORD_RESET", label: "Doc Password Reset" },
              { value: "DOCUMENT_PASSWORD_VERIFIED", label: "Doc Password Verified" },
              { value: "DOCUMENT_PASSWORD_VERIFY_FAILED", label: "Doc Password Failed" },
              { value: "ARCHIVE_PASSWORD_CONFIGURED", label: "Archive Password Setup" },
              { value: "ARCHIVE_UNLOCK_SUCCESS", label: "Archive Unlocked" },
              { value: "ARCHIVE_UNLOCK_FAILED", label: "Archive Unlock Failed" },
              { value: "ARCHIVE_AUTO_LOCKED", label: "Archive Locked" },
              { value: "ARCHIVE_ACCESS_DENIED", label: "Archive Access Denied" },
              { value: "ARCHIVE_PASSWORD_RESET", label: "Archive Password Reset" },
              { value: "DOCUMENT_ARCHIVED", label: "Document Archived" },
              { value: "DOCUMENT_RESTORED_FROM_ARCHIVE", label: "Restored From Archive" },
            ],
          },
          {
            key: "user",
            label: "User filter",
            value: userFilter,
            onChange: (v) => {
              setUserFilter(v);
              setPage(1);
            },
            options: [
              { value: "ALL", label: "All users" },
              ...uniqueUsers.map((email) => ({ value: email, label: email })),
            ],
          },
          {
            key: "outcome",
            label: "Status filter",
            value: outcomeFilter,
            onChange: (v) => {
              setOutcomeFilter(v);
              setPage(1);
            },
            options: [
              { value: "ALL", label: "All outcomes" },
              { value: "SUCCESS", label: "Success" },
              { value: "DENIED", label: "Denied" },
              { value: "FAILURE", label: "Failure" },
            ],
          },
        ]}
      />

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-[#EBEBEB] bg-white overflow-hidden shadow-2xs">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#6B7280]">
            <History className="w-6 h-6 mx-auto mb-2 text-[#9CA3AF]" />
            No matching audit events found.
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full divide-y divide-[#EBEBEB] text-sm">
                <thead className="bg-[#FAFAFA] text-left text-[11px] font-semibold uppercase tracking-wider text-[#737373]">
                  <tr>
                    <th className="px-4 py-3">Event ID</th>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Document</th>
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F2F2]">
                  {paginated.map((ev) => (
                    <tr key={ev.id} className="hover:bg-[#FAFAFA]">
                      <td className="px-4 py-3 font-mono text-xs text-[#737373]" title={ev.event_id}>
                        #{ev.sequence_number} · {ev.event_id?.slice(0, 8)}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#171717]">
                        {ev.actor_email || ev.actor_id || "—"}
                      </td>
                      <td className="px-4 py-3">
                        <AuditActionBadge
                          action={ev.action}
                          outcome={ev.outcome}
                          metadata={ev.metadata}
                        />
                      </td>
                      <td className="px-4 py-3 text-xs text-[#525252]">
                        {ev.document_filename || "—"}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#6B7280] whitespace-nowrap">
                        {formatDateTime(ev.timestamp)}
                      </td>
                      <td className="px-4 py-3">
                        <OutcomeBadge outcome={ev.outcome} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-[#EBEBEB]">
              {paginated.map((ev) => (
                <div key={ev.id} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <AuditActionBadge action={ev.action} outcome={ev.outcome} metadata={ev.metadata} />
                    <OutcomeBadge outcome={ev.outcome} />
                  </div>
                  <p className="text-xs font-medium text-[#171717]">
                    {ev.document_filename || "Account / System event"}
                  </p>
                  <p className="text-[11px] text-[#6B7280]">
                    #{ev.sequence_number} · {ev.actor_email || "System"} · {formatDateTime(ev.timestamp)}
                  </p>
                </div>
              ))}
            </div>

            <Pagination
              page={safePage}
              totalPages={totalPages}
              totalItems={filtered.length}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          </>
        )}
      </div>
    </div>
  );
}
