import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { FileText, History, Info, Lock, RotateCcw, ShieldOff, Trash2 } from "lucide-react";
import { documentService } from "../services/documentService";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { SearchFilterBar } from "../components/common/SearchFilterBar";
import { Pagination } from "../components/common/Pagination";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { EmptyState } from "../components/common/EmptyState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { extractErrorMessage, formatBytes, formatDateTime } from "../utils/format";

const PAGE_SIZE = 8;

export function DeletedDocuments() {
  const { user } = useAuth();
  const toast = useToast();

  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("deleted_newest");
  const [page, setPage] = useState(1);
  const [purgeTarget, setPurgeTarget] = useState(null);
  const [purging, setPurging] = useState(false);
  const [restoringId, setRestoringId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await documentService.listDeleted();
      setDocs(list);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load deleted documents."));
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
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "deleted_oldest") return new Date(a.deleted_at) - new Date(b.deleted_at);
        if (sortBy === "name") return a.original_filename.localeCompare(b.original_filename);
        return new Date(b.deleted_at) - new Date(a.deleted_at);
      });
  }, [docs, search, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleRestore = async (doc) => {
    if (restoringId || purging) return;
    setRestoringId(doc.id);
    try {
      await documentService.restore(doc.id);
      toast.success(
        `"${doc.original_filename}" restored as private. Previous sharing permissions were removed.`
      );
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to restore document."));
    } finally {
      setRestoringId(null);
    }
  };

  const confirmPermanentDelete = async () => {
    if (!purgeTarget || purging || restoringId) return;
    setPurging(true);
    try {
      await documentService.permanentlyDelete(purgeTarget.id);
      toast.success(`"${purgeTarget.original_filename}" permanently deleted.`);
      setPurgeTarget(null);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to permanently delete document."));
    } finally {
      setPurging(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Deleted Documents"
        description="Soft-deleted documents retained in private GridFS storage. Restoring returns a document strictly as Private."
        actions={
          <Link to="/documents">
            <Button variant="outline">Back to My Documents</Button>
          </Link>
        }
      />

      <div className="flex items-start gap-2.5 rounded-2xl border border-[#B6D4EF]/70 bg-[#F0F6FB] px-4 py-3 text-xs text-[#171717]">
        <Info className="w-4 h-4 text-sky-800 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Soft deletion immediately revokes all active shares and blocks every recipient.{" "}
          <strong>Restoring</strong> moves the document back to <strong>My Documents as Private</strong>{" "}
          without restoring previous permissions. <strong>Permanently deleting</strong> removes both the encrypted GridFS binary and metadata forever while keeping audit logs intact.
        </p>
      </div>

      <SearchFilterBar
        searchValue={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search deleted documents by filename..."
        filters={[
          {
            key: "sort",
            label: "Sort",
            value: sortBy,
            onChange: setSortBy,
            options: [
              { value: "deleted_newest", label: "Recently deleted" },
              { value: "deleted_oldest", label: "Oldest deleted" },
              { value: "name", label: "Filename (A-Z)" },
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
          icon={Trash2}
          title={docs.length === 0 ? "No deleted documents" : "No matching deleted records"}
          description={
            docs.length === 0
              ? "When you delete a document from My Documents, it moves here until you restore or permanently delete it."
              : "Try clearing your search filter."
          }
          action={
            docs.length === 0 && (
              <Link to="/documents">
                <Button variant="outline">Go to My Documents</Button>
              </Link>
            )
          }
        />
      ) : (
        <div className="rounded-2xl border border-[#EBEBEB] bg-white overflow-hidden shadow-2xs">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#EBEBEB] bg-[#FAFAFA] text-xs font-medium text-[#6B7280]">
                <tr>
                  <th className="px-5 py-3">Document Name</th>
                  <th className="px-5 py-3">Original Owner</th>
                  <th className="px-5 py-3">Deleted On</th>
                  <th className="px-5 py-3">Recovery State</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {paginated.map((doc) => {
                  const ownerLabel =
                    doc.owner?.full_name || doc.owner?.name || user?.full_name || user?.name || user?.email;
                  const canRestore = doc.recoverable !== false;
                  const busy = restoringId === doc.id || purging;
                  return (
                    <tr key={doc.id} className="hover:bg-[#FAFAFA]/70 transition-colors">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FFF2F0] text-rose-700 shrink-0">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-[#171717] break-words">
                              {doc.original_filename}
                            </p>
                            <p className="text-[11px] text-[#737373]">
                              {doc.file_extension?.replace(".", "").toUpperCase()} · {formatBytes(doc.file_size)}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#525252]">
                        <p className="font-medium text-[#171717]">{ownerLabel}</p>
                        {doc.owner?.email && <p className="text-[#737373]">{doc.owner.email}</p>}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#525252] whitespace-nowrap">
                        {formatDateTime(doc.deleted_at)}
                      </td>
                      <td className="px-5 py-3.5">
                        {canRestore ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#FBF8E9] px-2.5 py-0.5 text-xs font-medium text-amber-900 border border-[#F5DF91]">
                            <Lock className="w-3 h-3" />
                            Private on Restore
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 border border-rose-200/80">
                            <ShieldOff className="w-3 h-3" />
                            Binary Purged
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center justify-end gap-2">
                          <Link
                            to={`/audit-logs?documentId=${doc.id}`}
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#525252] hover:bg-[#F3F3F3] hover:text-[#171717]"
                            title="View audit history"
                          >
                            <History className="w-3.5 h-3.5" />
                            Audit
                          </Link>
                          {canRestore && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => handleRestore(doc)}
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              {restoringId === doc.id ? "Restoring..." : "Restore"}
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="dangerSoft"
                            size="sm"
                            disabled={busy}
                            onClick={() => setPurgeTarget(doc)}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Permanently Delete
                          </Button>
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
            {paginated.map((doc) => {
              const ownerLabel =
                doc.owner?.full_name || doc.owner?.name || user?.full_name || user?.name || user?.email;
              const canRestore = doc.recoverable !== false;
              const busy = restoringId === doc.id || purging;
              return (
                <div key={doc.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-sm text-[#171717] break-words">
                        {doc.original_filename}
                      </p>
                      <p className="text-xs text-[#6B7280] mt-0.5">Owner: {ownerLabel}</p>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#FBF8E9] px-2 py-0.5 text-[11px] font-medium text-amber-900 border border-[#F5DF91] shrink-0">
                      {canRestore ? "Recoverable" : "Purged"}
                    </span>
                  </div>
                  <p className="text-xs text-[#6B7280]">
                    {doc.file_extension?.replace(".", "").toUpperCase()} · {formatBytes(doc.file_size)} · Deleted{" "}
                    {formatDateTime(doc.deleted_at)}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {canRestore && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => handleRestore(doc)}
                        className="flex-1 gap-1"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {restoringId === doc.id ? "Restoring..." : "Restore"}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="dangerSoft"
                      size="sm"
                      disabled={busy}
                      onClick={() => setPurgeTarget(doc)}
                      className="flex-1 gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Permanently Delete
                    </Button>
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

      <ConfirmDialog
        open={Boolean(purgeTarget)}
        title="Permanently Delete Document?"
        message={`Permanently deleting "${purgeTarget?.original_filename}" cannot be undone. This removes the encrypted file from GridFS storage and deletes its metadata forever while preserving tamper-evident audit logs.`}
        confirmLabel="Permanently Delete"
        loading={purging}
        onConfirm={confirmPermanentDelete}
        onCancel={() => !purging && setPurgeTarget(null)}
      />
    </div>
  );
}
