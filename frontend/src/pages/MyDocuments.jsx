import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Eye, FileText, Lock, Share2, Trash2, Upload, Users } from "lucide-react";
import { documentService } from "../services/documentService";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { SearchFilterBar } from "../components/common/SearchFilterBar";
import { Pagination } from "../components/common/Pagination";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { EmptyState } from "../components/common/EmptyState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { StatusBadge } from "../components/common/Badges";
import { FavouriteButton } from "../components/documents/FavouriteButton";
import { ShareDocumentModal } from "../components/sharing/ShareDocumentModal";
import { extractErrorMessage, formatBytes, formatDateTime } from "../utils/format";

const PAGE_SIZE = 8;

export function MyDocuments() {
  const toast = useToast();
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sharingFilter, setSharingFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState("newest");
  const [page, setPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [shareTarget, setShareTarget] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await documentService.listMine();
      setDocs(list);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load your documents."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs
      .filter((d) => {
        if (q && !d.original_filename.toLowerCase().includes(q)) return false;
        if (sharingFilter === "SHARED" && (d.share_count || 0) === 0) return false;
        if (sharingFilter === "PRIVATE" && (d.share_count || 0) > 0) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "oldest") return new Date(a.created_at) - new Date(b.created_at);
        if (sortBy === "name") return a.original_filename.localeCompare(b.original_filename);
        if (sortBy === "size") return (b.file_size || 0) - (a.file_size || 0);
        return new Date(b.created_at) - new Date(a.created_at);
      });
  }, [docs, search, sharingFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleDownload = async (doc) => {
    try {
      const blob = await documentService.downloadBlob(doc.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.original_filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${doc.original_filename}`);
    } catch (err) {
      toast.error(extractErrorMessage(err, "Download failed."));
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await documentService.remove(deleteTarget.id);
      toast.success(`Deleted ${deleteTarget.original_filename}`);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to delete document."));
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={6} />;

  const sharedCount = docs.filter((d) => (d.share_count || 0) > 0).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="My Documents"
        description="Private documents stored in MongoDB GridFS (fs.files / fs.chunks) and served strictly through Flask authorization."
        actions={
          <Link to="/upload">
            <Button>
              <Upload className="w-4 h-4" />
              Upload Document
            </Button>
          </Link>
        }
      />

      {/* Mini Document Statistics */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl border border-[#EBEBEB] bg-white px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#737373]">Total</p>
          <p className="text-xl font-semibold text-[#171717] mt-0.5">{docs.length}</p>
        </div>
        <div className="rounded-xl border border-[#EBEBEB] bg-white px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#737373]">Shared</p>
          <p className="text-xl font-semibold text-[#171717] mt-0.5">{sharedCount}</p>
        </div>
        <div className="rounded-xl border border-[#EBEBEB] bg-white px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#737373]">Private Only</p>
          <p className="text-xl font-semibold text-[#171717] mt-0.5">{docs.length - sharedCount}</p>
        </div>
      </div>

      <SearchFilterBar
        searchValue={search}
        onSearchChange={(val) => {
          setSearch(val);
          setPage(1);
        }}
        searchPlaceholder="Search documents by filename..."
        filters={[
          {
            key: "sharing",
            label: "Sharing status",
            value: sharingFilter,
            onChange: (val) => {
              setSharingFilter(val);
              setPage(1);
            },
            options: [
              { value: "ALL", label: "All statuses" },
              { value: "SHARED", label: "Shared" },
              { value: "PRIVATE", label: "Private" },
            ],
          },
          {
            key: "sort",
            label: "Sort order",
            value: sortBy,
            onChange: setSortBy,
            options: [
              { value: "newest", label: "Newest first" },
              { value: "oldest", label: "Oldest first" },
              { value: "name", label: "Filename A–Z" },
              { value: "size", label: "Largest size" },
            ],
          },
        ]}
      />

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          icon={FileText}
          title={docs.length === 0 ? "No documents uploaded yet" : "No matching documents"}
          description={
            docs.length === 0
              ? "Upload a confidential document to store it privately in MongoDB GridFS."
              : "Try adjusting your search query or filters."
          }
          action={
            docs.length === 0 ? (
              <Link to="/upload">
                <Button>
                  <Upload className="w-4 h-4" />
                  Upload first document
                </Button>
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="rounded-2xl border border-[#EBEBEB] bg-white overflow-hidden shadow-2xs">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full divide-y divide-[#EBEBEB] text-sm">
              <thead className="bg-[#FAFAFA] text-left text-[11px] font-semibold uppercase tracking-wider text-[#737373]">
                <tr>
                  <th className="px-5 py-3">Document Name</th>
                  <th className="px-5 py-3">File Type</th>
                  <th className="px-5 py-3">Upload Date</th>
                  <th className="px-5 py-3">Size</th>
                  <th className="px-5 py-3">Sharing Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F2F2]">
                {paginated.map((doc) => (
                  <tr key={doc.id} className="hover:bg-[#FAFAFA] transition-colors">
                    <td className="px-5 py-3.5">
                      <Link
                        to={`/documents/${doc.id}`}
                        className="font-medium text-[#171717] hover:underline flex items-center gap-2"
                      >
                        <FileText className="w-4 h-4 text-[#737373] shrink-0" />
                        <span className="truncate max-w-[240px]">{doc.original_filename}</span>
                      </Link>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-[#525252] uppercase">
                      {doc.file_extension?.replace(".", "")}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#6B7280] whitespace-nowrap">
                      {formatDateTime(doc.created_at)}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#525252]">{formatBytes(doc.file_size)}</td>
                    <td className="px-5 py-3.5">
                      {doc.share_count > 0 ? (
                        <Link
                          to={`/documents/${doc.id}/sharing`}
                          className="inline-flex items-center gap-1 rounded-full bg-[#F0F6FB] px-2.5 py-0.5 text-xs font-medium text-sky-800 border border-[#B6D4EF]/70"
                        >
                          <Users className="w-3 h-3" />
                          Shared ({doc.share_count})
                        </Link>
                      ) : (
                        <StatusBadge status="PRIVATE" />
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-1">
                        <Link
                          to={`/documents/${doc.id}`}
                          className="rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3] hover:text-[#171717]"
                          title="View document"
                        >
                          <Eye className="w-4 h-4" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDownload(doc)}
                          className="rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3] hover:text-[#171717] cursor-pointer"
                          title="Download document"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setShareTarget(doc)}
                          className="rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3] hover:text-[#171717] cursor-pointer"
                          title="Share document"
                        >
                          <Share2 className="w-4 h-4" />
                        </button>
                        <FavouriteButton
                          documentId={doc.id}
                          isFavourite={Boolean(doc.is_favourite)}
                          onToggle={(nextFav) =>
                            setDocs((prev) =>
                              prev.map((d) => (d.id === doc.id ? { ...d, is_favourite: nextFav } : d))
                            )
                          }
                        />
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(doc)}
                          className="rounded-lg p-1.5 text-rose-600 hover:bg-[#FFF2F0] cursor-pointer"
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

          {/* Mobile Card List */}
          <div className="md:hidden divide-y divide-[#EBEBEB]">
            {paginated.map((doc) => (
              <div key={doc.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <Link to={`/documents/${doc.id}`} className="font-medium text-sm text-[#171717]">
                    {doc.original_filename}
                  </Link>
                  {doc.share_count > 0 ? (
                    <span className="text-xs font-medium text-sky-800 bg-[#F0F6FB] px-2 py-0.5 rounded-full">
                      Shared ({doc.share_count})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs text-[#525252]">
                      <Lock className="w-3 h-3" /> Private
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#6B7280]">
                  {doc.file_extension?.toUpperCase()} · {formatBytes(doc.file_size)} ·{" "}
                  {formatDateTime(doc.created_at)}
                </p>
                <div className="flex items-center gap-2">
                  <Link to={`/documents/${doc.id}`} className="flex-1">
                    <Button variant="outline" size="sm" className="w-full">
                      View
                    </Button>
                  </Link>
                  <Button variant="soft" size="sm" className="flex-1" onClick={() => setShareTarget(doc)}>
                    Share
                  </Button>
                  <FavouriteButton
                    documentId={doc.id}
                    isFavourite={Boolean(doc.is_favourite)}
                    onToggle={(nextFav) =>
                      setDocs((prev) =>
                        prev.map((d) => (d.id === doc.id ? { ...d, is_favourite: nextFav } : d))
                      )
                    }
                  />
                  <Button variant="dangerSoft" size="sm" onClick={() => setDeleteTarget(doc)}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <Pagination
            page={safePage}
            totalPages={totalPages}
            totalItems={filtered.length}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
          />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Move to Deleted Documents?"
        message={`Deleting "${deleteTarget?.original_filename}" moves it to Deleted Documents, immediately revokes all active shares, and blocks all recipient access. You can later restore it as Private or permanently delete it.`}
        confirmLabel="Delete Document"
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <ShareDocumentModal
        open={Boolean(shareTarget)}
        document={shareTarget}
        onClose={() => setShareTarget(null)}
        onShared={() => load()}
      />
    </div>
  );
}
