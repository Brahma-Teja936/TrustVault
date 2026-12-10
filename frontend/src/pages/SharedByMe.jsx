import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Ban, Settings2, Share2 } from "lucide-react";
import { sharingService } from "../services/sharingService";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { SearchFilterBar } from "../components/common/SearchFilterBar";
import { Pagination } from "../components/common/Pagination";
import { Avatar } from "../components/common/Avatar";
import { PermissionBadge, StatusBadge } from "../components/common/Badges";
import { Button } from "../components/common/Button";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { EmptyState } from "../components/common/EmptyState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { extractErrorMessage, formatDateTime } from "../utils/format";

const PAGE_SIZE = 8;

export function SharedByMe() {
  const toast = useToast();
  const [shares, setShares] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revoking, setRevoking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await sharingService.listSharedByMe();
      setShares(list);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load sharing activity."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return shares.filter((s) => {
      const docName = (s.document?.original_filename || "").toLowerCase();
      const recEmail = (s.recipient?.email || "").toLowerCase();
      if (q && !docName.includes(q) && !recEmail.includes(q)) return false;
      if (statusFilter !== "ALL" && s.status !== statusFilter) return false;
      return true;
    });
  }, [shares, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handlePermissionChange = async (share, nextPermission) => {
    try {
      await sharingService.updatePermission(share.id, nextPermission);
      toast.success(`Updated ${share.recipient?.email} to ${nextPermission}`);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Unable to update permission."));
    }
  };

  const confirmRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await sharingService.revokeShare(revokeTarget.id);
      toast.success(`Access revoked for ${revokeTarget.recipient?.email}`);
      setRevokeTarget(null);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to revoke access."));
    } finally {
      setRevoking(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Shared By Me"
        description="Track every colleague you granted access to, adjust VIEW/DOWNLOAD rights, or revoke immediately."
      />

      <SearchFilterBar
        searchValue={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search by document name or recipient email..."
        filters={[
          {
            key: "status",
            label: "Share status",
            value: statusFilter,
            onChange: (v) => {
              setStatusFilter(v);
              setPage(1);
            },
            options: [
              { value: "ALL", label: "All statuses" },
              { value: "ACTIVE", label: "Active only" },
              { value: "REVOKED", label: "Revoked only" },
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
          icon={Share2}
          title="No shares found"
          description="Share a document from My Documents to grant VIEW or DOWNLOAD access to registered colleagues."
          action={
            <Link to="/documents">
              <Button variant="outline">Go to My Documents</Button>
            </Link>
          }
        />
      ) : (
        <div className="rounded-2xl border border-[#EBEBEB] bg-white overflow-hidden shadow-2xs">
          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full divide-y divide-[#EBEBEB] text-sm">
              <thead className="bg-[#FAFAFA] text-left text-[11px] font-semibold uppercase tracking-wider text-[#737373]">
                <tr>
                  <th className="px-5 py-3">Document Name</th>
                  <th className="px-5 py-3">Recipient</th>
                  <th className="px-5 py-3">Permission</th>
                  <th className="px-5 py-3">Date Shared</th>
                  <th className="px-5 py-3">Access Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F2F2]">
                {paginated.map((share) => (
                  <tr key={share.id} className="hover:bg-[#FAFAFA]">
                    <td className="px-5 py-3.5 font-medium text-[#171717]">
                      <Link to={`/documents/${share.document_id}`} className="hover:underline">
                        {share.document?.original_filename || share.document_id}
                      </Link>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={share.recipient?.name || share.recipient?.email} size="sm" />
                        <div>
                          <p className="text-sm font-medium text-[#171717]">{share.recipient?.name}</p>
                          <p className="text-xs text-[#6B7280]">{share.recipient?.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      {share.status === "ACTIVE" ? (
                        <select
                          aria-label={`Change permission for ${share.recipient?.email}`}
                          value={share.permission}
                          onChange={(e) => handlePermissionChange(share, e.target.value)}
                          className="rounded-lg border border-[#E2E2E2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#171717]"
                        >
                          <option value="VIEW">VIEW</option>
                          <option value="DOWNLOAD">DOWNLOAD</option>
                        </select>
                      ) : (
                        <PermissionBadge permission={share.permission} />
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#6B7280] whitespace-nowrap">
                      {formatDateTime(share.created_at)}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge status={share.status} />
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-2">
                        <Link to={`/documents/${share.document_id}/sharing`}>
                          <Button variant="outline" size="sm">
                            <Settings2 className="w-3.5 h-3.5" />
                            Details
                          </Button>
                        </Link>
                        {share.status === "ACTIVE" && (
                          <Button variant="dangerSoft" size="sm" onClick={() => setRevokeTarget(share)}>
                            <Ban className="w-3.5 h-3.5" />
                            Revoke
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-[#EBEBEB]">
            {paginated.map((share) => (
              <div key={share.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium text-sm text-[#171717]">{share.document?.original_filename}</p>
                  <StatusBadge status={share.status} />
                </div>
                <p className="text-xs text-[#6B7280]">Recipient: {share.recipient?.email}</p>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <PermissionBadge permission={share.permission} />
                  {share.status === "ACTIVE" && (
                    <Button variant="dangerSoft" size="sm" onClick={() => setRevokeTarget(share)}>
                      Revoke Access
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

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke Document Access?"
        message="This user will no longer be able to access this document through TrustVault."
        confirmLabel="Revoke Access"
        loading={revoking}
        onConfirm={confirmRevoke}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
