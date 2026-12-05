import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, FileUp, Shield } from "lucide-react";
import { documentsApi } from "../services/api";
import { useToast } from "../context/ToastContext";
import { extractErrorMessage, formatBytes } from "../utils/format";

export function UploadDocumentPage() {
  const toast = useToast();
  const navigate = useNavigate();

  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [uploadedDoc, setUploadedDoc] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!file) {
      setError("Please select a file to upload.");
      return;
    }
    setError("");
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const resp = await documentsApi.upload(formData);
      const doc = resp.data?.document;
      setUploadedDoc(doc);
      toast.success("Document uploaded securely to private storage.");
    } catch (err) {
      setError(extractErrorMessage(err, "Upload failed."));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Upload Confidential Document</h1>
        <p className="text-sm text-slate-500 mt-1">
          Files are validated by extension, MIME type, and signature, hashed with SHA-256, and encrypted in private S3.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {uploadedDoc ? (
        <div className="rounded-xl border border-emerald-200 bg-white p-6 space-y-4">
          <div className="flex items-center gap-3 text-emerald-700">
            <CheckCircle2 className="w-6 h-6" />
            <h2 className="text-base font-semibold">Upload Verified & Stored Privately</h2>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm bg-slate-50 rounded-lg p-4 border border-slate-200">
            <div>
              <dt className="text-xs text-slate-500">Filename</dt>
              <dd className="font-medium text-slate-900">{uploadedDoc.original_filename}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Size</dt>
              <dd className="font-medium text-slate-900">{formatBytes(uploadedDoc.file_size)}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-slate-500">SHA-256 Checksum</dt>
              <dd className="font-mono text-xs text-slate-700 break-all">{uploadedDoc.sha256_checksum}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => navigate(`/documents/${uploadedDoc.id}/share`)}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              Share this document
            </button>
            <button
              type="button"
              onClick={() => navigate("/documents")}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Go to My Documents
            </button>
            <button
              type="button"
              onClick={() => {
                setUploadedDoc(null);
                setFile(null);
              }}
              className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:text-slate-900"
            >
              Upload another
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          <div>
            <label htmlFor="doc-file" className="block text-sm font-medium text-slate-700 mb-2">
              Select document
            </label>
            <label
              htmlFor="doc-file"
              className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 cursor-pointer hover:border-slate-400 transition-colors"
            >
              <FileUp className="w-8 h-8 text-slate-500 mb-2" />
              <span className="text-sm font-medium text-slate-800">
                {file ? file.name : "Click to choose a file"}
              </span>
              <span className="mt-1 text-xs text-slate-500">
                {file
                  ? `${formatBytes(file.size)}`
                  : "Allowed: PDF, PNG, JPG, TXT, CSV, DOCX, XLSX (up to 10 MB)"}
              </span>
              <input
                id="doc-file"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.txt,.csv,.docx,.xlsx"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
            </label>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg bg-slate-50 p-3 text-xs text-slate-600 border border-slate-200">
            <Shield className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" />
            <span>
              Documents are private by default. Only you can view, download, or share them unless you explicitly grant access.
            </span>
          </div>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => navigate("/documents")}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={uploading || !file}
              className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {uploading ? "Encrypting & uploading..." : "Upload securely"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
