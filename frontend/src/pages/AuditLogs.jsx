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
              { value: "LOGIN_SUCCESS", label: "Login" },
              { value: "LOGIN_FAILURE", label: "Login Failure" },
              { value: "DOCUMENT_UPLOAD", label: "Upload" },
              { value: "DOCUMENT_VIEW", label: "View" },
              { value: "DOCUMENT_DOWNLOAD", label: "Download" },
              { value: "DOCUMENT_SHARE", label: "Share" },
              { value: "DOCUMENT_REVOKE", label: "Access Revoked" },
              { value: "DOCUMENT_DELETE", label: "Delete" },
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
