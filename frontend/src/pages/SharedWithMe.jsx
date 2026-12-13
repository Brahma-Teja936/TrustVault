import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Eye, Flag, ShieldBan, UserCheck, Users } from "lucide-react";
import { documentService } from "../services/documentService";
import { spamService } from "../services/spamService";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { SearchFilterBar } from "../components/common/SearchFilterBar";
import { Pagination } from "../components/common/Pagination";
import { LockedBadge, PermissionBadge, StatusBadge } from "../components/common/Badges";
import { Button } from "../components/common/Button";
import { DropdownMenu } from "../components/common/DropdownMenu";
import { EmptyState } from "../components/common/EmptyState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { FavouriteButton } from "../components/documents/FavouriteButton";
import { classifyDocumentAccessError, DocumentPasswordPromptModal } from "../components/documents/DocumentLockModals";
import { ReportSpamModal, ReportUserModal } from "../components/spam/SpamReportModals";
import { extractErrorMessage, formatBytes, formatDateTime } from "../utils/format";

const PAGE_SIZE = 8;

export function SharedWithMe() {
  const toast = useToast();
  const [docs, setDocs] = useState([]);
  const [blockedIds, setBlockedIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [permFilter, setPermFilter] = useState("ALL");
  const [page, setPage] = useState(1);

  const [spamTarget, setSpamTarget] = useState(null);
  const [reportUserTarget, setReportUserTarget] = useState(null);
  const [pwPromptDoc, setPwPromptDoc] = useState(null);
  const [pwPromptError, setPwPromptError] = useState("");
  const [pwPromptLoading, setPwPromptLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [list, blocked] = await Promise.all([
        documentService.listSharedWithMe(),
        spamService.listBlockedUsers(),
      ]);
      setDocs(list);
      setBlockedIds(new Set(blocked.map((b) => b.blocked_user_id)));
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load shared documents."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs.filter((d) => {
      if (
        q &&
        !d.original_filename.toLowerCase().includes(q) &&
        !(d.owner?.email || "").toLowerCase().includes(q)
      ) {
        return false;
      }
      if (permFilter !== "ALL" && d.permission !== permFilter) return false;
      return true;
    });
  }, [docs, search, permFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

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

  const handleToggleBlock = async (owner) => {
    if (!owner?.id) return;
    const isBlocked = blockedIds.has(owner.id);
    try {
      if (isBlocked) {
        await spamService.unblockUser(owner.id);
        toast.success(`Unblocked ${owner.email || owner.name}.`);
      } else {
        await spamService.blockUser(owner.id);
        toast.success(`Blocked future document shares from ${owner.email || owner.name}.`);
      }
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Unable to update block setting."));
    }
  };

  const buildMenuItems = (doc) => {
    const owner = doc.owner;
    const isBlocked = Boolean(owner?.id && blockedIds.has(owner.id));
    return [
      {
        label: "Report as Spam",
        icon: ShieldBan,
        onClick: () => setSpamTarget(doc),
      },
      {
        label: "Report User",
        icon: Flag,
        onClick: () =>
          setReportUserTarget({
            user: owner || { id: doc.owner_id, name: "Sender" },
            documentId: doc.id,
          }),
      },
      ...(owner?.id
        ? [
            {
              label: isBlocked ? "Unblock User" : "Block User",
              icon: isBlocked ? UserCheck : ShieldBan,
              danger: !isBlocked,
              onClick: () => handleToggleBlock(owner),
            },
          ]
        : []),
    ];
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Shared With Me"
        description="Confidential documents colleagues have shared with you. Access is verified on every request."
      />

      <SearchFilterBar
        searchValue={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search by document name or owner email..."
        filters={[
          {
            key: "perm",
            label: "Permission",
            value: permFilter,
            onChange: (v) => {
              setPermFilter(v);
              setPage(1);
            },
            options: [
              { value: "ALL", label: "All permissions" },
              { value: "VIEW", label: "View Only" },
              { value: "DOWNLOAD", label: "Download" },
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
          icon={Users}
          title="No documents shared with you"
          description="When a colleague shares a document with VIEW or DOWNLOAD permission, it appears here."
        />
      ) : (
        <div className="rounded-2xl border border-[#EBEBEB] bg-white overflow-visible shadow-2xs">
          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full divide-y divide-[#EBEBEB] text-sm">
              <thead className="bg-[#FAFAFA] text-left text-[11px] font-semibold uppercase tracking-wider text-[#737373]">
                <tr>
                  <th className="px-5 py-3">Document Name</th>
                  <th className="px-5 py-3">Owner</th>
                  <th className="px-5 py-3">Date Shared</th>
                  <th className="px-5 py-3">Permission</th>
                  <th className="px-5 py-3">Access Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F2F2]">
                {paginated.map((doc) => (
                  <tr key={doc.share_id || doc.id} className="hover:bg-[#FAFAFA]">
                    <td className="px-5 py-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={`/documents/${doc.id}`} className="font-medium text-[#171717] hover:underline">
                          {doc.original_filename}
                        </Link>
                        <LockedBadge isLocked={doc.is_locked} />
                      </div>
                      <p className="text-[11px] text-[#737373]">{formatBytes(doc.file_size)}</p>
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="text-sm font-medium text-[#171717]">{doc.owner?.name}</p>
                      <p className="text-xs text-[#6B7280]">{doc.owner?.email}</p>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#6B7280] whitespace-nowrap">
                      {formatDateTime(doc.shared_at)}
                    </td>
                    <td className="px-5 py-3.5">
                      <PermissionBadge permission={doc.permission} />
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge status="ACTIVE" />
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-2">
                        <FavouriteButton
                          documentId={doc.id}
                          isFavourite={Boolean(doc.is_favourite)}
                          onToggle={(nextFav) =>
                            setDocs((prev) =>
                              prev.map((d) => (d.id === doc.id ? { ...d, is_favourite: nextFav } : d))
                            )
                          }
                        />
                        <Link to={`/documents/${doc.id}`}>
                          <Button variant="outline" size="sm">
                            <Eye className="w-3.5 h-3.5" />
                            View
                          </Button>
                        </Link>
                        {doc.permission === "DOWNLOAD" && (
                          <Button size="sm" onClick={() => handleDownload(doc)}>
                            <Download className="w-3.5 h-3.5" />
                            Download
                          </Button>
                        )}
                        <DropdownMenu items={buildMenuItems(doc)} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-[#EBEBEB]">
            {paginated.map((doc) => (
              <div key={doc.share_id || doc.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <Link to={`/documents/${doc.id}`} className="font-medium text-sm text-[#171717] block">
                      {doc.original_filename}
                    </Link>
                    <LockedBadge isLocked={doc.is_locked} />
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <PermissionBadge permission={doc.permission} />
                    <DropdownMenu items={buildMenuItems(doc)} />
                  </div>
                </div>
                <p className="text-xs text-[#6B7280]">
                  Owner: {doc.owner?.name} ({doc.owner?.email})
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <Link to={`/documents/${doc.id}`} className="flex-1">
                    <Button variant="outline" size="sm" className="w-full">
                      View Details & Content
                    </Button>
                  </Link>
                  <FavouriteButton
                    documentId={doc.id}
                    isFavourite={Boolean(doc.is_favourite)}
                    onToggle={(nextFav) =>
                      setDocs((prev) =>
                        prev.map((d) => (d.id === doc.id ? { ...d, is_favourite: nextFav } : d))
                      )
                    }
                  />
                  {doc.permission === "DOWNLOAD" && (
                    <Button size="sm" onClick={() => handleDownload(doc)}>
                      <Download className="w-3.5 h-3.5" />
                    </Button>
                  )}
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

      <ReportSpamModal
        open={Boolean(spamTarget)}
        document={spamTarget}
        onClose={() => setSpamTarget(null)}
        onReported={(reportedDoc) => {
          setDocs((prev) => prev.filter((d) => d.id !== reportedDoc.id));
        }}
      />

      <ReportUserModal
        open={Boolean(reportUserTarget)}
        targetUser={reportUserTarget?.user}
        documentId={reportUserTarget?.documentId}
        onClose={() => setReportUserTarget(null)}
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
