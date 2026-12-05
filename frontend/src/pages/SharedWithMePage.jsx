import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Eye, Users } from "lucide-react";
import { documentsApi } from "../services/api";
import { useToast } from "../context/ToastContext";
import { PermissionBadge } from "../components/Badges";
import { EmptyState } from "../components/EmptyState";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { extractErrorMessage, formatBytes, formatDateTime } from "../utils/format";

export function SharedWithMePage() {
  const toast = useToast();
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const resp = await documentsApi.listSharedWithMe();
        if (active) setDocs(resp.data?.documents || []);
      } catch (err) {
        if (active) setError(extractErrorMessage(err, "Failed to load shared documents."));
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  const handleDownload = async (doc) => {
    try {
      const resp = await documentsApi.downloadBlob(doc.id);
      const url = URL.createObjectURL(resp.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.original_filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${doc.original_filename}`);
    } catch (err) {
      toast.error(extractErrorMessage(err, "Download denied."));
    }
  };

  if (loading) return <LoadingSpinner label="Loading shared documents..." />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Shared With Me</h1>
        <p className="text-sm text-slate-500 mt-1">
          Documents shared with you by colleagues. Permissions are enforced on every server request.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {docs.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No documents shared with you"
          description="When a colleague grants you VIEW or DOWNLOAD access to a confidential document, it will appear here."
        />
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Document</th>
                  <th className="px-5 py-3">Owner</th>
                  <th className="px-5 py-3">Permission</th>
                  <th className="px-5 py-3">Size</th>
                  <th className="px-5 py-3">Shared Date</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {docs.map((doc) => (
                  <tr key={doc.share_id || doc.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3.5 font-medium text-slate-900">{doc.original_filename}</td>
                    <td className="px-5 py-3.5 text-slate-600">
                      <p className="font-medium text-slate-800">{doc.owner?.name}</p>
                      <p className="text-xs text-slate-500">{doc.owner?.email}</p>
                    </td>
                    <td className="px-5 py-3.5">
                      <PermissionBadge permission={doc.permission} />
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">{formatBytes(doc.file_size)}</td>
                    <td className="px-5 py-3.5 text-slate-500 whitespace-nowrap">{formatDateTime(doc.shared_at)}</td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-2">
                        <Link
                          to={`/documents/${doc.id}/view`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View
                        </Link>
                        {/* Only render download button for DOWNLOAD permission (server still enforces 403) */}
                        {doc.permission === "DOWNLOAD" && (
                          <button
                            type="button"
                            onClick={() => handleDownload(doc)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
