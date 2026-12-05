import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CheckCircle2, History, RefreshCw, ShieldAlert } from "lucide-react";
import { auditApi } from "../services/api";
import { useToast } from "../context/ToastContext";
import { OutcomeBadge } from "../components/Badges";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { extractErrorMessage, formatDateTime } from "../utils/format";

export function AuditLogsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const documentId = searchParams.get("documentId") || "";
  const toast = useToast();

  const [events, setEvents] = useState([]);
  const [verification, setVerification] = useState(null);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const resp = documentId
        ? await auditApi.listForDocument(documentId, { limit: 150 })
        : await auditApi.list({ limit: 150 });
      setEvents(resp.data?.events || []);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load audit logs."));
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const handleVerifyChain = async () => {
    setVerifying(true);
    try {
      const resp = await auditApi.verify();
      const v = resp.data?.verification;
      setVerification(v);
      if (v?.valid) {
        toast.success(`Audit chain verified (${v.event_count} events, ${v.checkpoints_verified} checkpoints).`);
      } else {
        toast.error("Audit integrity verification detected anomalies!");
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, "Verification failed."));
    } finally {
      setVerifying(false);
    }
  };

  if (loading) return <LoadingSpinner label="Loading tamper-evident audit trail..." />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Audit Logs</h1>
          <p className="text-sm text-slate-500 mt-1">
            {documentId
              ? `Filtered to document ${documentId}`
              : "Scoped security audit trail linked by SHA-256 hash chain."}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {documentId && (
            <button
              type="button"
              onClick={() => setSearchParams({})}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Show all my logs
            </button>
          )}
          <button
            type="button"
            disabled={verifying}
            onClick={handleVerifyChain}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${verifying ? "animate-spin" : ""}`} />
            {verifying ? "Verifying..." : "Verify Integrity"}
          </button>
        </div>
      </div>

      {verification && (
        <div
          className={`rounded-xl border p-4 flex items-start gap-3 ${
            verification.valid
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {verification.valid ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
          )}
          <div className="text-sm">
            <p className="font-semibold">
              {verification.valid ? "Hash Chain & Checkpoints Valid" : "Tampering or Discontinuity Detected"}
            </p>
            <p className="text-xs mt-0.5 opacity-90">
              Events verified: {verification.event_count} · Signed checkpoints verified:{" "}
              {verification.checkpoints_verified}/{verification.checkpoint_count} · Head:{" "}
              <span className="font-mono">{verification.chain_head_hash?.slice(0, 16)}...</span>
            </p>
            {verification.errors?.length > 0 && (
              <ul className="mt-2 list-disc list-inside text-xs">
                {verification.errors.map((errMsg, i) => (
                  <li key={i}>{errMsg}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        {events.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <History className="w-6 h-6 mx-auto mb-2 text-slate-400" />
            No authorized audit records found.
          </div>
        ) : (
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
                  <th className="px-4 py-3">Entry Hash</th>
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
                    <td className="px-4 py-3 font-mono text-xs text-slate-500" title={ev.entry_hash}>
                      {ev.entry_hash?.slice(0, 12)}...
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
