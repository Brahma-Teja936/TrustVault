import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Eye, FileText, History, Share2, Trash2, Upload, Users } from "lucide-react";
import { documentsApi } from "../services/api";
import { useToast } from "../context/ToastContext";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState } from "../components/EmptyState";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { extractErrorMessage, formatBytes, formatDateTime } from "../utils/format";

export function MyDocumentsPage() {
  const toast = useToast();
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const resp = await documentsApi.listMine();
      setDocs(resp.data?.documents || []);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load your documents."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments]);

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
      toast.error(extractErrorMessage(err, "Failed to download document."));
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await documentsApi.remove(deleteTarget.id);
      toast.success(`Deleted ${deleteTarget.original_filename}`);
      setDeleteTarget(null);
      await loadDocuments();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to delete document."));
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <LoadingSpinner label="Loading your documents..." />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">My Documents</h1>
          <p className="text-sm text-slate-500 mt-1">
            Private encrypted documents you own. Manage sharing and permissions at any time.
          </p>
        </div>
        <Link
          to="/upload"
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 shrink-0"
        >
          <Upload className="w-4 h-4" />
          Upload Document
        </Link>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {docs.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No documents uploaded yet"
          description="Upload a confidential PDF, image, text, or Office document to store it privately in Amazon S3."
          action={
            <Link
              to="/upload"
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              <Upload className="w-4 h-4" />
              Upload first document
            </Link>
          }
        />
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Filename</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3">Size</th>
                  <th className="px-5 py-3">Uploaded</th>
                  <th className="px-5 py-3">Sharing</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {docs.map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3.5 font-medium text-slate-900">{doc.original_filename}</td>
                    <td className="px-5 py-3.5 uppercase text-xs font-mono text-slate-600">
                      {doc.file_extension?.replace(".", "")}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">{formatBytes(doc.file_size)}</td>
                    <td className="px-5 py-3.5 text-slate-500 whitespace-nowrap">{formatDateTime(doc.created_at)}</td>
                    <td className="px-5 py-3.5">
                      {doc.share_count > 0 ? (
                        <Link
                          to={`/documents/${doc.id}/shares`}
                          className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-700 border border-sky-200 hover:bg-sky-100"
                        >
                          <Users className="w-3 h-3" />
                          Shared ({doc.share_count})
                        </Link>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                          Private
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <Link
                          to={`/documents/${doc.id}/view`}
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          title="View document"
                        >
                          <Eye className="w-4 h-4" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDownload(doc)}
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          title="Download document"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                        <Link
                          to={`/documents/${doc.id}/share`}
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          title="Share document"
                        >
                          <Share2 className="w-4 h-4" />
                        </Link>
                        <Link
                          to={`/documents/${doc.id}/shares`}
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          title="Manage sharing"
                        >
                          <Users className="w-4 h-4" />
                        </Link>
                        <Link
                          to={`/audit?documentId=${doc.id}`}
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          title="Document audit history"
                        >
                          <History className="w-4 h-4" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(doc)}
                          className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                          title="Delete document"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete document?"
        message={`Deleting "${deleteTarget?.original_filename}" immediately revokes all active shares and removes the private stored object. Audit history will be preserved.`}
        confirmLabel="Delete document"
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
