import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Archive, Download, Eye, FileText, Lock, Search, Share2, Trash2, Unlock, Upload, Users, X } from "lucide-react";
import { documentService } from "../services/documentService";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { Pagination } from "../components/common/Pagination";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { EmptyState } from "../components/common/EmptyState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { LockedBadge, StatusBadge } from "../components/common/Badges";
import { FavouriteButton } from "../components/documents/FavouriteButton";
import {
  classifyDocumentAccessError,
  DocumentPasswordPromptModal,
  ManageDocumentLockModal,
} from "../components/documents/DocumentLockModals";
import { ShareDocumentModal } from "../components/sharing/ShareDocumentModal";
import { extractErrorMessage, formatBytes, formatDateTime } from "../utils/format";

const PAGE_SIZE = 8;

export function MyDocuments() {
  const toast = useToast();
  const [docs, setDocs] = useState([]);
  const [stats, setStats] = useState({ total: 0, shared: 0, private: 0 });
  const [totalFiltered, setTotalFiltered] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const [initialLoading, setInitialLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState("");

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [fileType, setFileType] = useState("all");
  const [dateRange, setDateRange] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [sharingFilter, setSharingFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState("newest");
  const [page, setPage] = useState(1);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [shareTarget, setShareTarget] = useState(null);
  const [lockTarget, setLockTarget] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [archiving, setArchiving] = useState(false);
  const [pwPromptDoc, setPwPromptDoc] = useState(null);
  const [pwPromptError, setPwPromptError] = useState("");
  const [pwPromptLoading, setPwPromptLoading] = useState(false);

  // Debounce search requests (300ms)
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    if (dateRange === "custom" && startDate && endDate && startDate > endDate) {
      setError("Start date must be before or equal to end date.");
      return;
    }

    setFetching(true);
    setError("");
    try {
      const result = await documentService.searchMine({
        q: debouncedQuery || undefined,
        file_type: fileType !== "all" ? fileType : undefined,
        date_range: dateRange !== "all" ? dateRange : undefined,
        start_date: dateRange === "custom" && startDate ? startDate : undefined,
        end_date: dateRange === "custom" && endDate ? endDate : undefined,
        sharing: sharingFilter !== "ALL" ? sharingFilter : undefined,
        sort: sortBy,
        page,
        limit: PAGE_SIZE,
      });
      setDocs(result.documents || []);
      setTotalFiltered(result.total ?? 0);
      setTotalPages(Math.max(1, result.total_pages ?? 1));
      setStats(result.stats || { total: 0, shared: 0, private: 0 });
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load your documents."));
    } finally {
      setFetching(false);
      setInitialLoading(false);
    }
  }, [debouncedQuery, fileType, dateRange, startDate, endDate, sharingFilter, sortBy, page]);

  useEffect(() => {
    load();
  }, [load]);

  const clearAllFilters = () => {
    setSearchInput("");
    setDebouncedQuery("");
    setFileType("all");
    setDateRange("all");
    setStartDate("");
    setEndDate("");
    setSharingFilter("ALL");
    setSortBy("newest");
    setPage(1);
  };

  const handleDownload = async (doc, suppliedPassword = null) => {
    if (doc.is_locked && !suppliedPassword) {
      setPwPromptDoc(doc);
      setPwPromptError("");
      return;
    }
    if (suppliedPassword) setPwPromptLoading(true);
    setPwPromptError("");
    try {
      const blob = await documentService.downloadBlob(doc.id, suppliedPassword);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.original_filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setPwPromptDoc(null);
      toast.success(`Downloaded ${doc.original_filename}`);
    } catch (err) {
      const classified = classifyDocumentAccessError(err, doc.is_locked);
      if (classified.kind === "password_required") {
        setDocs((prev) => prev.map((d) => (d.id === doc.id ? { ...d, is_locked: true } : d)));
        setPwPromptDoc({ ...doc, is_locked: true });
        setPwPromptError("");
      } else if (classified.kind === "password_error") {
        setPwPromptDoc(doc);
        setPwPromptError(classified.message);
      } else {
        setPwPromptDoc(null);
        setPwPromptError("");
        toast.error(classified.message);
      }
    } finally {
      setPwPromptLoading(false);
    }
  };

  const confirmArchive = async () => {
    if (!archiveTarget) return;
    setArchiving(true);
    try {
      await documentService.archive(archiveTarget.id);
      toast.success(`"${archiveTarget.original_filename}" moved to Archive.`);
      setArchiveTarget(null);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to archive document."));
    } finally {
      setArchiving(false);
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

  if (initialLoading) return <LoadingSkeleton rows={6} />;

  const hasActiveFilters =
    Boolean(debouncedQuery) ||
    fileType !== "all" ||
    dateRange !== "all" ||
    sharingFilter !== "ALL";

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
          <p className="text-xl font-semibold text-[#171717] mt-0.5">{stats.total}</p>
        </div>
        <div className="rounded-xl border border-[#EBEBEB] bg-white px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#737373]">Shared</p>
          <p className="text-xl font-semibold text-[#171717] mt-0.5">{stats.shared}</p>
        </div>
        <div className="rounded-xl border border-[#EBEBEB] bg-white px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#737373]">Private Only</p>
          <p className="text-xl font-semibold text-[#171717] mt-0.5">{stats.private}</p>
        </div>
      </div>

      {/* Compact Search, File Type, Date Filter & Sort Bar */}
      <div className="rounded-xl border border-[#EBEBEB] bg-white p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setPage(1);
              }}
              placeholder="Search documents by name, type or keyword..."
              className="w-full rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] pl-9 pr-9 py-2 text-sm text-[#171717] placeholder:text-[#9CA3AF] focus:bg-white focus:border-[#2563EB] focus:outline-none"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput("");
                  setDebouncedQuery("");
                  setPage(1);
                }}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#171717] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="File type filter"
              value={fileType}
              onChange={(e) => {
                setFileType(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#E5E5E5] bg-white px-3 py-2 text-xs font-medium text-[#171717] focus:border-[#2563EB] focus:outline-none"
            >
              <option value="all">All Documents</option>
              <option value="pdf">PDF</option>
              <option value="word">Word Documents</option>
              <option value="excel">Excel Documents</option>
              <option value="image">Images</option>
              <option value="other">Other Files</option>
            </select>

            <select
              aria-label="Upload date filter"
              value={dateRange}
              onChange={(e) => {
                setDateRange(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#E5E5E5] bg-white px-3 py-2 text-xs font-medium text-[#171717] focus:border-[#2563EB] focus:outline-none"
            >
              <option value="all">Any Upload Date</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="custom">Custom Date Range</option>
            </select>

            <select
              aria-label="Sharing status"
              value={sharingFilter}
              onChange={(e) => {
                setSharingFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#E5E5E5] bg-white px-3 py-2 text-xs font-medium text-[#171717] focus:border-[#2563EB] focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value="SHARED">Shared</option>
              <option value="PRIVATE">Private</option>
            </select>

            <select
              aria-label="Sort order"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#E5E5E5] bg-white px-3 py-2 text-xs font-medium text-[#171717] focus:border-[#2563EB] focus:outline-none"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="name_asc">Name A–Z</option>
              <option value="name_desc">Name Z–A</option>
              <option value="size_desc">File Size: Largest First</option>
              <option value="size_asc">File Size: Smallest First</option>
            </select>
          </div>
        </div>

        {dateRange === "custom" && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#F0F0F0]">
            <label className="text-xs text-[#6B7280] flex items-center gap-2">
              From
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-[#E5E5E5] bg-white px-2.5 py-1.5 text-xs text-[#171717]"
              />
            </label>
            <label className="text-xs text-[#6B7280] flex items-center gap-2">
              To
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-[#E5E5E5] bg-white px-2.5 py-1.5 text-xs text-[#171717]"
              />
            </label>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {fetching && (
        <p className="text-xs text-[#737373]">Searching your encrypted document catalog...</p>
      )}

      {docs.length === 0 ? (
        <EmptyState
          icon={FileText}
          title={hasActiveFilters ? "No matching documents found" : "No documents uploaded yet"}
          description={
            hasActiveFilters
              ? "Try adjusting your search keywords, file type filter, or date range."
              : "Upload a confidential document to store it privately in MongoDB GridFS."
          }
          action={
            hasActiveFilters ? (
              <Button variant="outline" onClick={clearAllFilters}>
                Clear search &amp; filters
              </Button>
            ) : (
              <Link to="/upload">
                <Button>
                  <Upload className="w-4 h-4" />
                  Upload first document
                </Button>
              </Link>
            )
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
                {docs.map((doc) => (
                  <tr key={doc.id} className="hover:bg-[#FAFAFA] transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <Link
                          to={`/documents/${doc.id}`}
                          className="font-medium text-[#171717] hover:underline flex items-center gap-2 min-w-0"
                        >
                          <FileText className="w-4 h-4 text-[#737373] shrink-0" />
                          <span className="truncate max-w-[210px]">{doc.original_filename}</span>
                        </Link>
                        <LockedBadge isLocked={doc.is_locked} />
                      </div>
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
                        <button
                          type="button"
                          onClick={() => setLockTarget(doc)}
                          className="rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3] hover:text-[#171717] cursor-pointer"
                          title={doc.is_locked ? "Manage document lock" : "Lock document"}
                        >
                          {doc.is_locked ? <Unlock className="w-4 h-4 text-amber-700" /> : <Lock className="w-4 h-4" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => setArchiveTarget(doc)}
                          className="rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3] hover:text-[#171717] cursor-pointer"
                          title="Move to Archive"
                        >
                          <Archive className="w-4 h-4" />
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
            {docs.map((doc) => (
              <div key={doc.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <Link to={`/documents/${doc.id}`} className="font-medium text-sm text-[#171717] block break-words">
                      {doc.original_filename}
                    </Link>
                    <LockedBadge isLocked={doc.is_locked} />
                  </div>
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
                  <Button variant="outline" size="sm" onClick={() => setLockTarget(doc)} title="Lock/Unlock">
                    {doc.is_locked ? <Unlock className="w-3.5 h-3.5 text-amber-700" /> : <Lock className="w-3.5 h-3.5" />}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setArchiveTarget(doc)} title="Archive">
                    <Archive className="w-3.5 h-3.5" />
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
            page={page}
            totalPages={totalPages}
            totalItems={totalFiltered}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
          />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Move to Bin?"
        message={`Deleting "${deleteTarget?.original_filename}" moves it to Bin, immediately revokes all active shares, and blocks all recipient access. You can later restore it as Private or permanently delete it.`}
        confirmLabel="Move to Bin"
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title="Move to Archive?"
        message={`Archiving "${archiveTarget?.original_filename}" moves it to your password-protected Archive and immediately revokes any active sharing permissions.`}
        confirmLabel="Move to Archive"
        loading={archiving}
        onConfirm={confirmArchive}
        onCancel={() => setArchiveTarget(null)}
      />

      <ShareDocumentModal
        open={Boolean(shareTarget)}
        document={shareTarget}
        onClose={() => setShareTarget(null)}
        onShared={() => load()}
      />

      <ManageDocumentLockModal
        open={Boolean(lockTarget)}
        document={lockTarget}
        onClose={() => setLockTarget(null)}
        onUpdated={() => load()}
      />

      <DocumentPasswordPromptModal
        open={Boolean(pwPromptDoc)}
        document={pwPromptDoc}
        actionLabel="download"
        submitting={pwPromptLoading}
        error={pwPromptError}
        onSubmit={(pw) => pwPromptDoc && handleDownload(pwPromptDoc, pw)}
        onClose={() => {
          setPwPromptDoc(null);
          setPwPromptError("");
        }}
      />
    </div>
  );
}
