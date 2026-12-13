import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Archive, ArrowLeft, Download, Eye, Flag, Lock, Share2, ShieldAlert, ShieldBan, Trash2, Unlock } from "lucide-react";
import { documentService } from "../services/documentService";
import { sharingService } from "../services/sharingService";
import { useToast } from "../context/ToastContext";
import { Button } from "../components/common/Button";
import { LockedBadge, PermissionBadge, StatusBadge } from "../components/common/Badges";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { FavouriteButton } from "../components/documents/FavouriteButton";
import {
  classifyDocumentAccessError,
  DocumentPasswordPromptModal,
  ManageDocumentLockModal,
} from "../components/documents/DocumentLockModals";
import { ShareDocumentModal } from "../components/sharing/ShareDocumentModal";
import { ReportSpamModal, ReportUserModal } from "../components/spam/SpamReportModals";
import { extractErrorMessage, formatBytes, formatDateTime } from "../utils/format";

export function DocumentDetails() {
  const { id } = useParams();
  const toast = useToast();
  const navigate = useNavigate();

  const [doc, setDoc] = useState(null);
  const [shares, setShares] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [viewerOpen, setViewerOpen] = useState(false);
  const [blobUrl, setBlobUrl] = useState(null);
  const [textContent, setTextContent] = useState(null);
  const [loadingView, setLoadingView] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [reportSpamOpen, setReportSpamOpen] = useState(false);
  const [reportUserOpen, setReportUserOpen] = useState(false);
  const [lockModalOpen, setLockModalOpen] = useState(false);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [pwPromptAction, setPwPromptAction] = useState(null); // "view" | "download" | null
  const [pwPromptError, setPwPromptError] = useState("");
  const [pwPromptLoading, setPwPromptLoading] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const metadata = await documentService.getMetadata(id);
        if (!active) return;
        setDoc(metadata);
        if (metadata?.permission === "OWNER") {
          const shareList = await sharingService.listDocumentShares(id, false);
          if (active) setShares(shareList);
        }
      } catch (err) {
        if (active) {
          setError(extractErrorMessage(err, "Document not found or access denied."));
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [id]);

  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [blobUrl]);

  const handleViewDocument = async (suppliedPassword = null) => {
    if (doc?.is_locked && !suppliedPassword) {
      setPwPromptAction("view");
      setPwPromptError("");
      return;
    }
    if (suppliedPassword) setPwPromptLoading(true);
    setPwPromptError("");
    setLoadingView(true);
    try {
      const blob = await documentService.viewBlob(id, suppliedPassword);
      const ext = (doc?.file_extension || "").toLowerCase();
      if ([".txt", ".csv", ".doc", ".docx", ".xlsx"].includes(ext)) {
        setTextContent(await blob.text());
        setBlobUrl(null);
      } else {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        setBlobUrl(URL.createObjectURL(blob));
        setTextContent(null);
      }
      setPwPromptAction(null);
      setViewerOpen(true);
    } catch (err) {
      const classified = classifyDocumentAccessError(err, doc?.is_locked);
      if (classified.kind === "password_required") {
        setDoc((prev) => (prev ? { ...prev, is_locked: true } : prev));
        setPwPromptAction("view");
        setPwPromptError("");
      } else if (classified.kind === "password_error") {
        setPwPromptAction("view");
        setPwPromptError(classified.message);
      } else {
        setPwPromptAction(null);
        setPwPromptError("");
        toast.error(classified.message);
      }
    } finally {
      setLoadingView(false);
      setPwPromptLoading(false);
    }
  };

  const handleDownload = async (suppliedPassword = null) => {
    if (doc?.is_locked && !suppliedPassword) {
      setPwPromptAction("download");
      setPwPromptError("");
      return;
    }
    if (suppliedPassword) setPwPromptLoading(true);
    setPwPromptError("");
    try {
      const blob = await documentService.downloadBlob(id, suppliedPassword);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.original_filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setPwPromptAction(null);
      toast.success(`Downloaded ${doc.original_filename}`);
    } catch (err) {
      const classified = classifyDocumentAccessError(err, doc?.is_locked);
      if (classified.kind === "password_required") {
        setDoc((prev) => (prev ? { ...prev, is_locked: true } : prev));
        setPwPromptAction("download");
        setPwPromptError("");
      } else if (classified.kind === "password_error") {
        setPwPromptAction("download");
        setPwPromptError(classified.message);
      } else {
        setPwPromptAction(null);
        setPwPromptError("");
        toast.error(classified.message);
      }
    } finally {
      setPwPromptLoading(false);
    }
  };

  const handleArchive = async () => {
    setArchiving(true);
    try {
      await documentService.archive(id);
      toast.success(`"${doc.original_filename}" moved to Archive.`);
      navigate("/documents");
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to archive document."));
    } finally {
      setArchiving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await documentService.remove(id);
      toast.success("Document deleted.");
      navigate("/documents");
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to delete document."));
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;

  if (error) {
    return (
      <div className="max-w-lg mx-auto mt-8 rounded-2xl border border-rose-200 bg-white p-8 text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#FFF2F0] text-rose-600">
          <ShieldAlert className="w-5 h-5" />
        </div>
        <h1 className="text-lg font-semibold text-[#171717]">Access Denied or Not Found</h1>
        <p className="mt-1.5 text-sm text-[#6B7280]">{error}</p>
        <div className="mt-5">
          <Link to="/dashboard">
            <Button>Back to Dashboard</Button>
          </Link>
        </div>
      </div>
    );
  }

  const isOwner = doc?.permission === "OWNER";
  const canDownload = isOwner || doc?.permission === "DOWNLOAD";
  const ext = (doc?.file_extension || "").toLowerCase();

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to={isOwner ? "/documents" : "/shared-with-me"}
            className="rounded-lg p-1.5 text-[#525252] hover:bg-white border border-transparent hover:border-[#EBEBEB]"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold text-[#171717] truncate">{doc.original_filename}</h1>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <PermissionBadge permission={doc.permission} />
              <StatusBadge status={isOwner && shares.length > 0 ? "ACTIVE" : "PRIVATE"} />
              <LockedBadge isLocked={doc.is_locked} />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <FavouriteButton
            documentId={doc.id}
            isFavourite={Boolean(doc.is_favourite)}
            showLabel
            onToggle={(nextFav) => setDoc((prev) => (prev ? { ...prev, is_favourite: nextFav } : prev))}
          />
          <Button onClick={() => handleViewDocument()} disabled={loadingView}>
            <Eye className="w-4 h-4" />
            {loadingView ? "Opening..." : viewerOpen ? "Refresh Preview" : "View Document"}
          </Button>
          {canDownload ? (
            <Button variant="outline" onClick={() => handleDownload()}>
              <Download className="w-4 h-4" />
              Download
            </Button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#EBEBEB] bg-white px-3 py-2 text-xs text-[#6B7280]">
              <Lock className="w-3.5 h-3.5" />
              View Only
            </span>
          )}
          {!isOwner && (
            <>
              <Button variant="outline" size="sm" onClick={() => setReportSpamOpen(true)}>
                <ShieldBan className="w-3.5 h-3.5" />
                Report as Spam
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setReportUserOpen(true)}
              >
                <Flag className="w-3.5 h-3.5" />
                Report User
              </Button>
            </>
          )}
          {isOwner && (
            <>
              <Button variant="soft" onClick={() => setShareModalOpen(true)}>
                <Share2 className="w-4 h-4" />
                Share
              </Button>
              <Button variant="outline" onClick={() => setLockModalOpen(true)}>
                {doc.is_locked ? <Unlock className="w-4 h-4 text-amber-700" /> : <Lock className="w-4 h-4" />}
                {doc.is_locked ? "Manage Lock" : "Lock"}
              </Button>
              <Button variant="outline" onClick={() => setConfirmArchiveOpen(true)}>
                <Archive className="w-4 h-4" />
                Archive
              </Button>
              <Button variant="dangerSoft" onClick={() => setConfirmDeleteOpen(true)}>
                <Trash2 className="w-4 h-4" />
                Delete
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Metadata Panel */}
      <div className="rounded-2xl border border-[#EBEBEB] bg-white p-6 shadow-2xs">
        <h2 className="text-sm font-semibold text-[#171717] mb-4">Document Metadata</h2>
        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
          <div>
            <dt className="text-xs text-[#737373]">File Type</dt>
            <dd className="font-medium text-[#171717] mt-0.5 uppercase">
              {doc.file_extension?.replace(".", "")} ({doc.mime_type})
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#737373]">File Size</dt>
            <dd className="font-medium text-[#171717] mt-0.5">{formatBytes(doc.file_size)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[#737373]">Upload Date</dt>
            <dd className="font-medium text-[#171717] mt-0.5">{formatDateTime(doc.created_at)}</dd>
          </div>
          <div>
            <dt className="text-xs text-[#737373]">Owner / Sender</dt>
            <dd className="font-medium text-[#171717] mt-0.5 flex flex-wrap items-center gap-2">
              {isOwner ? (
                "You (Owner)"
              ) : (
                <>
                  <span>
                    {doc.owner?.name || `Owner ID ${doc.owner_id}`}
                    {doc.owner?.email ? ` (${doc.owner.email})` : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReportUserOpen(true)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                  >
                    <Flag className="w-3 h-3" />
                    Report User
                  </button>
                </>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#737373]">Sharing Status</dt>
            <dd className="font-medium text-[#171717] mt-0.5">
              {isOwner ? (shares.length > 0 ? `Shared with ${shares.length} user(s)` : "Private") : `Granted ${doc.permission}`}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#737373]">SHA-256 Checksum</dt>
            <dd className="font-mono text-xs text-[#525252] break-all mt-0.5">{doc.sha256_checksum}</dd>
          </div>
        </dl>
      </div>

      {/* Authenticated Stream Viewer */}
      {viewerOpen && (
        <div className="rounded-2xl border border-[#EBEBEB] bg-white p-5 shadow-2xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#171717]">Secure Document Preview</h2>
            <span className="text-xs text-[#737373]">Streamed via authenticated Flask backend</span>
          </div>

          {textContent !== null && (
            <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap rounded-xl bg-[#FAFAFA] p-4 font-mono text-xs text-[#171717] border border-[#EBEBEB]">
              {textContent}
            </pre>
          )}
          {blobUrl && ext === ".pdf" && (
            <iframe
              src={canDownload ? blobUrl : `${blobUrl}#toolbar=0&navpanes=0`}
              title={doc.original_filename}
              className="w-full h-[72vh] rounded-xl border border-[#EBEBEB]"
            />
          )}
          {blobUrl && [".png", ".jpg", ".jpeg"].includes(ext) && (
            <div className="flex justify-center bg-[#FAFAFA] rounded-xl p-4 border border-[#EBEBEB]">
              <img src={blobUrl} alt={doc.original_filename} className="max-h-[70vh] object-contain rounded-lg" />
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Move to Bin?"
        message={`Deleting "${doc.original_filename}" moves it to Bin, revokes all active shares immediately, and blocks recipient access.`}
        confirmLabel="Move to Bin"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />

      <ConfirmDialog
        open={confirmArchiveOpen}
        title="Move to Archive?"
        message={`Archiving "${doc.original_filename}" moves it into your password-protected Archive and revokes any active sharing permissions.`}
        confirmLabel="Move to Archive"
        loading={archiving}
        onConfirm={handleArchive}
        onCancel={() => setConfirmArchiveOpen(false)}
      />

      <ManageDocumentLockModal
        open={lockModalOpen}
        document={doc}
        onClose={() => setLockModalOpen(false)}
        onUpdated={(updated) => updated && setDoc(updated)}
      />

      <DocumentPasswordPromptModal
        open={Boolean(pwPromptAction)}
        document={doc}
        actionLabel={pwPromptAction || "access"}
        submitting={pwPromptLoading}
        error={pwPromptError}
        onSubmit={(pw) =>
          pwPromptAction === "download" ? handleDownload(pw) : handleViewDocument(pw)
        }
        onClose={() => {
          setPwPromptAction(null);
          setPwPromptError("");
        }}
      />

      <ShareDocumentModal
        open={shareModalOpen}
        document={doc}
        onClose={() => setShareModalOpen(false)}
        onShared={async () => {
          try {
            const shareList = await sharingService.listDocumentShares(id, false);
            setShares(shareList);
          } catch {
            // ignore refresh failure
          }
        }}
      />

      <ReportSpamModal
        open={reportSpamOpen}
        document={doc}
        onClose={() => setReportSpamOpen(false)}
        onReported={() => navigate("/spam", { replace: true })}
      />

      <ReportUserModal
        open={reportUserOpen}
        targetUser={doc?.owner || { id: doc?.owner_id, name: "Sender" }}
        documentId={doc?.id}
        onClose={() => setReportUserOpen(false)}
      />
    </div>
  );
}
