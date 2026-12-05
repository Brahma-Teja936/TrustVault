import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Download, Lock, ShieldAlert } from "lucide-react";
import { documentsApi } from "../services/api";
import { useToast } from "../context/ToastContext";
import { PermissionBadge } from "../components/Badges";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { extractErrorMessage, formatBytes } from "../utils/format";

export function DocumentViewerPage() {
  const { id } = useParams();
  const toast = useToast();

  const [doc, setDoc] = useState(null);
  const [blobUrl, setBlobUrl] = useState(null);
  const [textContent, setTextContent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let createdUrl = null;

    async function load() {
      setLoading(true);
      setError("");
      setBlobUrl(null);
      setTextContent(null);

      try {
        const metaResp = await documentsApi.getMetadata(id);
        const metadata = metaResp.data?.document;
        if (!active) return;
        setDoc(metadata);

        const viewResp = await documentsApi.viewBlob(id);
        if (!active) return;

        const blob = viewResp.data;
        const ext = (metadata?.file_extension || "").toLowerCase();
        if ([".txt", ".csv", ".docx", ".xlsx"].includes(ext)) {
          const text = await blob.text();
          if (active) setTextContent(text);
        } else {
          createdUrl = URL.createObjectURL(blob);
          if (active) setBlobUrl(createdUrl);
        }
      } catch (err) {
        if (active) {
          setError(
            extractErrorMessage(
              err,
              "Access denied or document not found. Your permission may have been revoked."
            )
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [id]);

  const handleDownload = async () => {
    if (!doc) return;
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
      toast.error(extractErrorMessage(err, "Download denied by server."));
    }
  };

  if (loading) return <LoadingSpinner label="Authorizing and streaming document..." />;

  if (error) {
    return (
      <div className="max-w-xl mx-auto mt-8 rounded-xl border border-rose-200 bg-white p-8 text-center shadow-xs">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h1 className="text-lg font-semibold text-slate-900">Access Denied or Unavailable</h1>
        <p className="mt-2 text-sm text-slate-600">{error}</p>
        <div className="mt-6 flex justify-center gap-3">
          <Link
            to="/shared"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Shared With Me
          </Link>
          <Link
            to="/documents"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            My Documents
          </Link>
        </div>
      </div>
    );
  }

  const canDownload = doc?.permission === "OWNER" || doc?.permission === "DOWNLOAD";
  const ext = (doc?.file_extension || "").toLowerCase();

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to={doc?.permission === "OWNER" ? "/documents" : "/shared"}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
            aria-label="Back to documents"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-900 truncate">{doc?.original_filename}</h1>
            <div className="flex items-center gap-2 mt-1">
              <PermissionBadge permission={doc?.permission} />
              <span className="text-xs text-slate-500">{formatBytes(doc?.file_size)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canDownload ? (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              <Download className="w-4 h-4" />
              Download
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-600">
              <Lock className="w-3.5 h-3.5" />
              Download disabled (View Only)
            </span>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        {textContent !== null && (
          <pre className="max-h-[75vh] overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-4 font-mono text-xs text-slate-800 border border-slate-200">
            {textContent}
          </pre>
        )}

        {blobUrl && ext === ".pdf" && (
          <iframe
            src={canDownload ? blobUrl : `${blobUrl}#toolbar=0&navpanes=0`}
            title={doc?.original_filename}
            className="w-full h-[75vh] rounded-lg border border-slate-200"
          />
        )}

        {blobUrl && [".png", ".jpg", ".jpeg"].includes(ext) && (
          <div className="flex justify-center bg-slate-50 rounded-lg p-4 border border-slate-200">
            <img
              src={blobUrl}
              alt={doc?.original_filename}
              className="max-h-[75vh] object-contain rounded"
            />
          </div>
        )}
      </div>
    </div>
  );
}
