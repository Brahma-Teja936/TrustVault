import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Ban, Share2, Users } from "lucide-react";
import { documentsApi, sharingApi } from "../services/api";
import { useToast } from "../context/ToastContext";
import { PermissionBadge, StatusBadge } from "../components/Badges";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState } from "../components/EmptyState";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { extractErrorMessage, formatDateTime } from "../utils/format";

export function ManageSharingPage() {
  const { id } = useParams();
  const toast = useToast();

  const [doc, setDoc] = useState(null);
  const [shares, setShares] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revoking, setRevoking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [docRes, sharesRes] = await Promise.all([
        documentsApi.getMetadata(id),
        sharingApi.listShares(id, true),
      ]);
      setDoc(docRes.data?.document || null);
      setShares(sharesRes.data?.shares || []);
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to load sharing permissions."));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const handlePermissionChange = async (share, nextPermission) => {
    try {
      await sharingApi.updatePermission(share.id, nextPermission);
      toast.success(`Updated ${share.recipient?.email} to ${nextPermission}`);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to update permission."));
    }
  };

  const confirmRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await sharingApi.revokeShare(revokeTarget.id);
      toast.success(`Access revoked immediately for ${revokeTarget.recipient?.email}`);
      setRevokeTarget(null);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to revoke access."));
    } finally {
      setRevoking(false);
    }
  };

  if (loading) return <LoadingSpinner label="Loading share recipients..." />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link to="/documents" className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100">
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Manage Sharing</h1>
            <p className="text-sm text-slate-500">{doc?.original_filename || "Document"}</p>
          </div>
        </div>

        <Link
          to={`/documents/${id}/share`}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 shrink-0"
        >
          <Share2 className="w-4 h-4" />
          Add Recipient
        </Link>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {shares.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No sharing history"
          description="This document has not been shared with any colleagues yet."
          action={
            <Link
              to={`/documents/${id}/share`}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              Share document
            </Link>
          }
        />
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Recipient</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Permission</th>
                  <th className="px-5 py-3">Shared / Revoked</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {shares.map((share) => (
                  <tr key={share.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-slate-900">{share.recipient?.name || "User"}</p>
                      <p className="text-xs text-slate-500">{share.recipient?.email}</p>
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge status={share.status} />
                    </td>
                    <td className="px-5 py-3.5">
                      {share.status === "ACTIVE" ? (
                        <select
                          aria-label={`Permission for ${share.recipient?.email}`}
                          value={share.permission}
                          onChange={(e) => handlePermissionChange(share, e.target.value)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                        >
                          <option value="VIEW">VIEW (View Only)</option>
                          <option value="DOWNLOAD">DOWNLOAD (View & Download)</option>
                        </select>
                      ) : (
                        <PermissionBadge permission={share.permission} />
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-500 whitespace-nowrap">
                      {share.status === "REVOKED"
                        ? `Revoked ${formatDateTime(share.revoked_at)}`
                        : `Shared ${formatDateTime(share.created_at)}`}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {share.status === "ACTIVE" ? (
                        <button
                          type="button"
                          onClick={() => setRevokeTarget(share)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          Revoke Access
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">Historical record</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke access immediately?"
        message={`Revoking access for ${revokeTarget?.recipient?.email} will immediately block all subsequent view and download requests, including old document IDs and URLs.`}
        confirmLabel="Revoke Access"
        loading={revoking}
        onConfirm={confirmRevoke}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
