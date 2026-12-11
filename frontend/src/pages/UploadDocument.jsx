import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { DocumentUploadForm } from "../components/documents/DocumentUploadForm";
import { formatBytes } from "../utils/format";

export function UploadDocument() {
  const navigate = useNavigate();
  const [uploadedDoc, setUploadedDoc] = useState(null);

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title="Upload Document"
        description="Files are validated server-side, checksummed with SHA-256, and stored privately by default."
      />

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
              }}
            >
              Upload another
            </Button>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-[#EBEBEB] bg-white p-7 shadow-2xs">
          <DocumentUploadForm
            onUploaded={(doc) => setUploadedDoc(doc)}
            onCancel={() => navigate("/documents")}
          />
        </div>
      )}
    </div>
  );
}
