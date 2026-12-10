import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, FileUp, Lock, X } from "lucide-react";
import { documentService } from "../services/documentService";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { extractErrorMessage, formatBytes } from "../utils/format";

const ALLOWED_EXTS = [".pdf", ".png", ".jpg", ".jpeg", ".txt", ".csv", ".docx", ".xlsx"];
const MAX_BYTES = 10 * 1024 * 1024;

export function UploadDocument() {
  const toast = useToast();
  const navigate = useNavigate();

  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [uploadedDoc, setUploadedDoc] = useState(null);

  const validateSelectedFile = (candidate) => {
    if (!candidate) return;
    const ext = candidate.name.includes(".")
      ? candidate.name.slice(candidate.name.lastIndexOf(".")).toLowerCase()
      : "";
    if (!ALLOWED_EXTS.includes(ext)) {
      setError(`Unsupported extension "${ext || "none"}". Allowed: ${ALLOWED_EXTS.join(", ")}`);
      setFile(null);
      return;
    }
    if (candidate.size <= 0) {
      setError("Empty files cannot be uploaded.");
      setFile(null);
      return;
    }
    if (candidate.size > MAX_BYTES) {
      setError(`File exceeds 10 MB limit (${formatBytes(candidate.size)}).`);
      setFile(null);
      return;
    }
    setError("");
    setFile(candidate);
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!file) {
      setError("Please select a valid document first.");
      return;
    }
    setError("");
    setUploading(true);
    setProgress(0);
    try {
      const doc = await documentService.upload(file, (evt) => {
        if (evt.total) {
          setProgress(Math.round((evt.loaded * 100) / evt.total));
        }
      });
      setProgress(100);
      setUploadedDoc(doc);
      toast.success(`"${doc.original_filename}" encrypted and stored privately.`);
    } catch (err) {
      setError(extractErrorMessage(err, "Upload failed."));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title="Upload Document"
        description="Files are validated server-side, checksummed with SHA-256, and stored privately in Amazon S3."
      />

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {uploadedDoc ? (
        <div className="rounded-2xl border border-emerald-200 bg-white p-7 space-y-5 shadow-2xs">
          <div className="flex items-center gap-3 text-emerald-700">
            <CheckCircle2 className="w-6 h-6" />
            <h2 className="text-base font-semibold">Document Uploaded & Private by Default</h2>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl bg-[#FAFAFA] p-4 border border-[#EBEBEB] text-sm">
            <div>
              <dt className="text-xs text-[#737373]">Filename</dt>
              <dd className="font-medium text-[#171717] mt-0.5">{uploadedDoc.original_filename}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#737373]">File Size</dt>
              <dd className="font-medium text-[#171717] mt-0.5">{formatBytes(uploadedDoc.file_size)}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-[#737373]">SHA-256 Checksum</dt>
              <dd className="font-mono text-xs text-[#525252] break-all mt-0.5">
                {uploadedDoc.sha256_checksum}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-3">
            <Button onClick={() => navigate(`/documents/${uploadedDoc.id}/sharing`)}>
              Share with Colleagues
            </Button>
            <Button variant="outline" onClick={() => navigate("/documents")}>
              View in My Documents
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setUploadedDoc(null);
                setFile(null);
                setProgress(0);
              }}
            >
              Upload another
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleUpload} className="rounded-2xl border border-[#EBEBEB] bg-white p-7 space-y-5 shadow-2xs">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              validateSelectedFile(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
              dragging ? "border-[#171717] bg-[#F5F5F5]" : "border-[#DEDEDE] bg-[#FAFAFA]"
            }`}
          >
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-white border border-[#EBEBEB] text-[#171717]">
              <FileUp className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-[#171717]">
              Drag and drop your confidential document here
            </p>
            <p className="mt-1 text-xs text-[#6B7280]">
              Accepted formats: PDF, PNG, JPG, TXT, CSV, DOCX, XLSX · Max 10 MB
            </p>

            <div className="mt-4">
              <label htmlFor="upload-file-input" className="inline-block">
                <span className="inline-flex items-center gap-2 rounded-lg bg-[#EFEFEF] hover:bg-[#E5E5E5] px-4 py-2 text-xs font-medium text-[#171717] cursor-pointer">
                  Browse files
                </span>
                <input
                  id="upload-file-input"
                  type="file"
                  accept={ALLOWED_EXTS.join(",")}
                  onChange={(e) => validateSelectedFile(e.target.files?.[0])}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          {file && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] px-4 py-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-[#171717] truncate">{file.name}</p>
                <p className="text-xs text-[#737373]">
                  {formatBytes(file.size)} · {file.type || "Document"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFile(null)}
                className="rounded-lg p-1 text-[#737373] hover:bg-[#EFEFEF] cursor-pointer"
                aria-label="Remove selected file"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {uploading && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-[#525252]">
                <span>Uploading and encrypting...</span>
                <span>{progress}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-[#EFEFEF] overflow-hidden">
                <div
                  className="h-full bg-[#171717] transition-all duration-200"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex items-start gap-2.5 rounded-xl bg-[#F0F6FB] p-3.5 text-xs text-[#171717] border border-[#B6D4EF]/60">
            <Lock className="w-4 h-4 text-sky-800 shrink-0 mt-0.5" />
            <span>
              Every uploaded file is <strong>private by default</strong>. Colleagues cannot view or download it unless you explicitly grant access.
            </span>
          </div>

          <div className="flex justify-end gap-2.5">
            <Button variant="outline" onClick={() => navigate("/documents")}>
              Cancel
            </Button>
            <Button type="submit" disabled={!file || uploading}>
              {uploading ? "Uploading..." : "Upload Document"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
