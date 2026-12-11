import { useState } from "react";
import { FileUp, Lock, X } from "lucide-react";
import { documentService } from "../../services/documentService";
import { useToast } from "../../context/ToastContext";
import { Button } from "../common/Button";
import { extractErrorMessage, formatBytes } from "../../utils/format";

export const ALLOWED_UPLOAD_EXTS = [".pdf", ".png", ".jpg", ".jpeg", ".txt", ".docx", ".doc"];
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export function DocumentUploadForm({
  onUploaded,
  onCancel,
  submitLabel = "Upload Document",
  cancelLabel = "Cancel",
  compact = false,
}) {
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const validateSelectedFile = (candidate) => {
    if (!candidate) return;
    const ext = candidate.name.includes(".")
      ? candidate.name.slice(candidate.name.lastIndexOf(".")).toLowerCase()
      : "";
    if (!ALLOWED_UPLOAD_EXTS.includes(ext)) {
      setError(
        `Unsupported extension "${ext || "none"}". Allowed: ${ALLOWED_UPLOAD_EXTS.join(", ")}`
      );
      setFile(null);
      return;
    }
    if (candidate.size <= 0) {
      setError("Empty files cannot be uploaded.");
      setFile(null);
      return;
    }
    if (candidate.size > MAX_UPLOAD_BYTES) {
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
      toast.success(`"${doc.original_filename}" encrypted and stored privately.`);
      setFile(null);
      onUploaded?.(doc);
    } catch (err) {
      const msg = extractErrorMessage(err, "Upload failed.");
      setError(msg);
      toast.error(msg);
    } finally {
      setUploading(false);
    }
  };

  return (
    <form onSubmit={handleUpload} className={compact ? "space-y-4" : "space-y-5"}>
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700"
        >
          {error}
        </div>
      )}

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
        className={`rounded-2xl border-2 border-dashed ${
          compact ? "p-6" : "p-8"
        } text-center transition-colors ${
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
          Accepted formats: PDF, DOC, DOCX, TXT, PNG, JPG, JPEG · Max 10 MB
        </p>

        <div className="mt-4">
          <label className="inline-block">
            <span className="inline-flex items-center gap-2 rounded-lg bg-[#EFEFEF] hover:bg-[#E5E5E5] px-4 py-2 text-xs font-medium text-[#171717] cursor-pointer">
              Browse files
            </span>
            <input
              type="file"
              accept={ALLOWED_UPLOAD_EXTS.join(",")}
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
            disabled={uploading}
            className="rounded-lg p-1 text-[#737373] hover:bg-[#EFEFEF] cursor-pointer disabled:opacity-50"
            aria-label="Remove selected file"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {uploading && (
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs text-[#525252]">
            <span>Uploading and verifying checksum...</span>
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
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel} disabled={uploading}>
            {cancelLabel}
          </Button>
        )}
        <Button type="submit" disabled={!file || uploading}>
          {uploading ? "Uploading..." : submitLabel}
        </Button>
      </div>
    </form>
  );
}
