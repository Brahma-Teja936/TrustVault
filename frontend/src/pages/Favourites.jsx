import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Eye, FileText, Share2, Star } from "lucide-react";
import { favouriteService } from "../services/favouriteService";
import { documentService } from "../services/documentService";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { SearchFilterBar } from "../components/common/SearchFilterBar";
import { Pagination } from "../components/common/Pagination";
import { LockedBadge, PermissionBadge } from "../components/common/Badges";
import { Button } from "../components/common/Button";
import { EmptyState } from "../components/common/EmptyState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { classifyDocumentAccessError, DocumentPasswordPromptModal } from "../components/documents/DocumentLockModals";
import { ShareDocumentModal } from "../components/sharing/ShareDocumentModal";
import { extractErrorMessage, formatBytes, formatDateTime } from "../utils/format";

const PAGE_SIZE = 8;

export function Favourites() {
  const toast = useToast();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [scopeFilter, setScopeFilter] = useState("ALL");
  const [pwPromptDoc, setPwPromptDoc] = useState(null);
  const [pwPromptError, setPwPromptError] = useState("");
  const [pwPromptLoading, setPwPromptLoading] = useState(false);
  const [sortBy, setSortBy] = useState("fav_newest");
  const [page, setPage] = useState(1);
  const [removingId, setRemovingId] = useState(null);
  const [shareTarget, setShareTarget] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await favouriteService.list();
      setItems(list);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load favourites."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter((item) => {
        const doc = item.document || {};
        const ownerEmail = (item.owner?.email || "").toLowerCase();
        const ownerName = (item.owner?.full_name || item.owner?.name || "").toLowerCase();
        if (
          q &&
          !(doc.original_filename || "").toLowerCase().includes(q) &&
          !ownerEmail.includes(q) &&
          !ownerName.includes(q)
        ) {
          return false;
        }
        if (scopeFilter === "OWNED" && !item.is_owner) return false;
        if (scopeFilter === "SHARED" && item.is_owner) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "fav_oldest") {
          return new Date(a.favourited_at) - new Date(b.favourited_at);
        }
        if (sortBy === "name") {
          return (a.document?.original_filename || "").localeCompare(
            b.document?.original_filename || ""
          );
        }
        return new Date(b.favourited_at) - new Date(a.favourited_at);
      });
  }, [items, search, scopeFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleRemoveFavourite = async (item) => {
    if (removingId) return;
    setRemovingId(item.document_id);
    try {
      await favouriteService.remove(item.document_id);
      toast.success(`Removed "${item.document?.original_filename}" from favourites.`);
      setItems((prev) => prev.filter((f) => f.document_id !== item.document_id));
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to remove favourite."));
    } finally {
      setRemovingId(null);
    }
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
        setItems((prev) =>
          prev.map((item) =>
            item.document_id === doc.id
              ? { ...item, document: { ...item.document, is_locked: true } }
              : item
          )
        );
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

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Favourites"
        description="Quick access to your starred documents across owned files and active shares."
      />

      <SearchFilterBar
        searchValue={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search favourites by document name or owner..."
        filters={[
          {
            key: "scope",
            label: "Source",
            value: scopeFilter,
            onChange: (v) => {
              setScopeFilter(v);
              setPage(1);
            },
            options: [
              { value: "ALL", label: "All favourites" },
              { value: "OWNED", label: "Owned by me" },
              { value: "SHARED", label: "Shared with me" },
            ],
          },
          {
            key: "sort",
            label: "Sort order",
            value: sortBy,
            onChange: setSortBy,
            options: [
              { value: "fav_newest", label: "Recently added" },
              { value: "fav_oldest", label: "Oldest added" },
              { value: "name", label: "Filename A–Z" },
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
          icon={Star}
          title={items.length === 0 ? "No favourite documents yet" : "No matching favourites"}
          description={
            items.length === 0
              ? "Click the star icon on any owned or shared document to pin it here for quick access."
              : "Try clearing your search or changing the filter."
          }
          action={
            items.length === 0 && (
              <Link to="/documents">
                <Button variant="outline">Browse My Documents</Button>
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
                  <th className="px-5 py-3">Owner</th>
                  <th className="px-5 py-3">Added to Favourites</th>
                  <th className="px-5 py-3">Access</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F2F2]">
                {paginated.map((item) => {
                  const doc = item.document;
                  const canDownload = item.is_owner || item.permission === "DOWNLOAD";
                  return (
                    <tr key={item.id} className="hover:bg-[#FAFAFA] transition-colors">
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/documents/${doc.id}`}
                            className="font-medium text-[#171717] hover:underline flex items-center gap-2"
                          >
                            <FileText className="w-4 h-4 text-[#737373] shrink-0" />
                            <span className="truncate max-w-[200px]">{doc.original_filename}</span>
                          </Link>
                          <LockedBadge isLocked={doc.is_locked} />
                        </div>
                        <p className="text-[11px] text-[#737373] pl-6">{formatBytes(doc.file_size)}</p>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-[#525252] uppercase">
                        {doc.file_extension?.replace(".", "")}
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        <p className="font-medium text-[#171717]">
                          {item.is_owner ? "You (Owner)" : item.owner?.full_name || item.owner?.name}
                        </p>
                        {!item.is_owner && item.owner?.email && (
                          <p className="text-[#6B7280]">{item.owner.email}</p>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#6B7280] whitespace-nowrap">
                        {formatDateTime(item.favourited_at)}
                      </td>
                      <td className="px-5 py-3.5">
                        <PermissionBadge permission={item.permission} />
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
                          {canDownload && (
                            <button
                              type="button"
                              onClick={() => handleDownload(doc)}
                              className="rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3] hover:text-[#171717] cursor-pointer"
                              title="Download document"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          )}
                          {item.is_owner && (
                            <button
                              type="button"
                              onClick={() => setShareTarget(doc)}
                              className="rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3] hover:text-[#171717] cursor-pointer"
                              title="Share document"
                            >
                              <Share2 className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={removingId === item.document_id}
                            onClick={() => handleRemoveFavourite(item)}
                            className="rounded-lg p-1.5 text-amber-500 hover:bg-amber-50 cursor-pointer disabled:opacity-50"
                            title="Remove from favourites"
                            aria-label="Remove from favourites"
                          >
                            <Star className="w-4 h-4 fill-amber-400 text-amber-500" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Card List */}
          <div className="md:hidden divide-y divide-[#EBEBEB]">
            {paginated.map((item) => {
              const doc = item.document;
              const canDownload = item.is_owner || item.permission === "DOWNLOAD";
              return (
                <div key={item.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <Link to={`/documents/${doc.id}`} className="font-medium text-sm text-[#171717]">
                      {doc.original_filename}
                    </Link>
                    <button
                      type="button"
                      disabled={removingId === item.document_id}
                      onClick={() => handleRemoveFavourite(item)}
                      className="rounded-lg p-1 text-amber-500 hover:bg-amber-50 cursor-pointer shrink-0"
                      aria-label="Remove from favourites"
                    >
                      <Star className="w-4 h-4 fill-amber-400 text-amber-500" />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B7280]">
                    <PermissionBadge permission={item.permission} />
                    <span>· {doc.file_extension?.replace(".", "").toUpperCase()}</span>
                    <span>· Starred {formatDateTime(item.favourited_at)}</span>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <Link to={`/documents/${doc.id}`} className="flex-1">
                      <Button variant="outline" size="sm" className="w-full">
                        <Eye className="w-3.5 h-3.5" />
                        View
                      </Button>
                    </Link>
                    {canDownload && (
                      <Button size="sm" onClick={() => handleDownload(doc)}>
                        <Download className="w-3.5 h-3.5" />
                      </Button>
                    )}
                    {item.is_owner && (
                      <Button variant="soft" size="sm" onClick={() => setShareTarget(doc)}>
                        <Share2 className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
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

      <ShareDocumentModal
        open={Boolean(shareTarget)}
        document={shareTarget}
        onClose={() => setShareTarget(null)}
        onShared={() => load()}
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
