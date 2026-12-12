import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Ban, Users } from "lucide-react";
import { documentService } from "../services/documentService";
import { sharingService } from "../services/sharingService";
import { useToast } from "../context/ToastContext";
import { MultiUserSharePanel } from "../components/sharing/MultiUserSharePanel";
import { Avatar } from "../components/common/Avatar";
import { Button } from "../components/common/Button";
import { PermissionBadge, StatusBadge } from "../components/common/Badges";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { EmptyState } from "../components/common/EmptyState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { extractErrorMessage, formatDateTime } from "../utils/format";

export function ManageSharing() {
  const { id } = useParams();
  const toast = useToast();

  const [doc, setDoc] = useState(null);
  const [shares, setShares] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revoking, setRevoking] = useState(false);
  const [selectedShareIds, setSelectedShareIds] = useState([]);
  const [bulkRevokeOpen, setBulkRevokeOpen] = useState(false);
  const [bulkRevoking, setBulkRevoking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [metadata, shareList] = await Promise.all([
        documentService.getMetadata(id),
        sharingService.listDocumentShares(id, true),
      ]);
      setDoc(metadata);
      setShares(shareList);
      setSelectedShareIds([]);
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to load document sharing settings."));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const handlePermissionUpdate = async (share, nextPermission) => {
    try {
      await sharingService.updatePermission(share.id, nextPermission);
      toast.success(`Updated ${share.recipient?.email} to ${nextPermission}`);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to update permission."));
    }
  };

  const confirmRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await sharingService.revokeShare(revokeTarget.id);
      toast.success(`Access revoked immediately for ${revokeTarget.recipient?.email}`);
      setRevokeTarget(null);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to revoke access."));
    } finally {
      setRevoking(false);
    }
  };

  const activeShares = shares.filter((s) => s.status === "ACTIVE");
  const allActiveSelected =
    activeShares.length > 0 && activeShares.every((s) => selectedShareIds.includes(s.id));

  const toggleSelectShare = (shareId) => {
    setSelectedShareIds((prev) =>
      prev.includes(shareId) ? prev.filter((sid) => sid !== shareId) : [...prev, shareId]
    );
  };

  const toggleSelectAllActive = () => {
    if (allActiveSelected) {
      setSelectedShareIds([]);
    } else {
      setSelectedShareIds(activeShares.map((s) => s.id));
    }
  };

  const confirmBulkRevoke = async () => {
    if (selectedShareIds.length === 0 || bulkRevoking) return;
    setBulkRevoking(true);
    try {
      const res = await sharingService.bulkRevoke(id, selectedShareIds);
      toast.success(`Revoked access for ${res?.revoked_count || selectedShareIds.length} recipient(s).`);
      if ((res?.failed_count || 0) > 0) {
        toast.error(`${res.failed_count} share(s) could not be revoked.`);
      }
      setBulkRevokeOpen(false);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to revoke selected shares."));
    } finally {
      setBulkRevoking(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link to={`/documents/${id}`} className="rounded-lg p-1.5 text-[#525252] hover:bg-white border border-transparent hover:border-[#EBEBEB]">
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-[#171717] tracking-tight">Manage Sharing & Permissions</h1>
          <p className="text-sm text-[#6B7280] break-words">{doc?.original_filename || "Confidential document"}</p>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Grant Access to Multiple Colleagues */}
      <div className="rounded-2xl border border-[#EBEBEB] bg-white p-6 shadow-2xs space-y-4">
        <h2 className="text-sm font-semibold text-[#171717]">Share with One or More Colleagues</h2>
        <MultiUserSharePanel document={doc} onShared={() => load()} />
      </div>

      {/* Existing Shares List */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[#171717]">Existing Shares ({shares.length})</h2>
          {selectedShareIds.length > 0 && (
            <Button
              type="button"
              variant="dangerSoft"
              size="sm"
              onClick={() => setBulkRevokeOpen(true)}
            >
              <Ban className="w-3.5 h-3.5" />
              Revoke Selected ({selectedShareIds.length})
            </Button>
          )}
        </div>
        {shares.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No recipients yet"
            description="This document is currently private. Use the panel above to share it with colleagues."
          />
        ) : (
          <div className="rounded-2xl border border-[#EBEBEB] bg-white overflow-hidden shadow-2xs">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full divide-y divide-[#EBEBEB] text-sm">
                <thead className="bg-[#FAFAFA] text-left text-[11px] font-semibold uppercase tracking-wider text-[#737373]">
                  <tr>
                    <th className="pl-5 pr-2 py-3 w-10">
                      <input
                        type="checkbox"
                        aria-label="Select all active shares"
                        checked={allActiveSelected}
                        disabled={activeShares.length === 0}
                        onChange={toggleSelectAllActive}
                        className="h-4 w-4 accent-[#171717] rounded"
                      />
                    </th>
                    <th className="px-4 py-3">Recipient</th>
                    <th className="px-5 py-3">Permission</th>
                    <th className="px-5 py-3">Access Status</th>
                    <th className="px-5 py-3">Date Shared</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F2F2]">
                  {shares.map((share) => {
                    const isActive = share.status === "ACTIVE";
                    return (
                      <tr key={share.id} className="hover:bg-[#FAFAFA]">
                        <td className="pl-5 pr-2 py-3.5">
                          <input
                            type="checkbox"
                            aria-label={`Select ${share.recipient?.email}`}
                            disabled={!isActive}
                            checked={selectedShareIds.includes(share.id)}
                            onChange={() => toggleSelectShare(share.id)}
                            className="h-4 w-4 accent-[#171717] rounded disabled:opacity-30"
                          />
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar name={share.recipient?.name || share.recipient?.email} size="sm" />
                            <div className="min-w-0">
                              <p className="font-medium text-[#171717] break-words">{share.recipient?.name}</p>
                              <p className="text-xs text-[#6B7280] break-all">{share.recipient?.email}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5">
                          {isActive ? (
                            <select
                              aria-label={`Permission for ${share.recipient?.email}`}
                              value={share.permission}
                              onChange={(e) => handlePermissionUpdate(share, e.target.value)}
                              className="rounded-lg border border-[#E2E2E2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#171717]"
                            >
                              <option value="VIEW">VIEW</option>
                              <option value="DOWNLOAD">DOWNLOAD</option>
                            </select>
                          ) : (
                            <PermissionBadge permission={share.permission} />
                          )}
                        </td>
                        <td className="px-5 py-3.5">
                          <StatusBadge status={share.status} />
                        </td>
                        <td className="px-5 py-3.5 text-xs text-[#6B7280] whitespace-nowrap">
                          {formatDateTime(share.created_at)}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          {isActive ? (
                            <Button variant="dangerSoft" size="sm" onClick={() => setRevokeTarget(share)}>
                              <Ban className="w-3.5 h-3.5" />
                              Revoke
                            </Button>
                          ) : (
                            <span className="text-xs text-[#9CA3AF]">
                              Revoked {formatDateTime(share.revoked_at)}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-[#EBEBEB]">
              {activeShares.length > 0 && (
                <div className="flex items-center justify-between px-4 py-3 bg-[#FAFAFA] text-xs font-medium text-[#171717]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      aria-label="Select all active shares mobile"
                      checked={allActiveSelected}
                      onChange={toggleSelectAllActive}
                      className="h-4 w-4 accent-[#171717] rounded"
                    />
                    Select all active ({activeShares.length})
                  </label>
                </div>
              )}
              {shares.map((share) => {
                const isActive = share.status === "ACTIVE";
                return (
                  <div key={share.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          aria-label={`Select mobile ${share.recipient?.email}`}
                          disabled={!isActive}
                          checked={selectedShareIds.includes(share.id)}
                          onChange={() => toggleSelectShare(share.id)}
                          className="mt-1 h-4 w-4 accent-[#171717] rounded disabled:opacity-30 shrink-0"
                        />
                        <Avatar name={share.recipient?.name || share.recipient?.email} size="sm" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#171717] break-words">
                            {share.recipient?.name}
                          </p>
                          <p className="text-xs text-[#6B7280] break-all">
                            {share.recipient?.email}
                          </p>
                        </div>
                      </div>
                      <StatusBadge status={share.status} />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs pl-6">
                      <div>
                        <span className="text-[#737373] mr-1.5">Permission:</span>
                        {isActive ? (
                          <select
                            aria-label={`Mobile permission for ${share.recipient?.email}`}
                            value={share.permission}
                            onChange={(e) => handlePermissionUpdate(share, e.target.value)}
                            className="rounded-lg border border-[#E2E2E2] bg-white px-2.5 py-1 text-xs font-medium text-[#171717]"
                          >
                            <option value="VIEW">VIEW</option>
                            <option value="DOWNLOAD">DOWNLOAD</option>
                          </select>
                        ) : (
                          <PermissionBadge permission={share.permission} />
                        )}
                      </div>
                      <span className="text-[11px] text-[#6B7280]">
                        Shared {formatDateTime(share.created_at)}
                      </span>
                    </div>

                    <div className="flex justify-end pl-6">
                      {isActive ? (
                        <Button variant="dangerSoft" size="sm" onClick={() => setRevokeTarget(share)}>
                          <Ban className="w-3.5 h-3.5" />
                          Revoke Access
                        </Button>
                      ) : (
                        <span className="text-xs text-[#9CA3AF]">
                          Revoked {formatDateTime(share.revoked_at)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Single Revoke Confirmation */}
      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke Document Access?"
        message="This user will no longer be able to access this document through TrustVault."
        confirmLabel="Revoke Access"
        loading={revoking}
        onConfirm={confirmRevoke}
        onCancel={() => setRevokeTarget(null)}
      />

      {/* Bulk Revoke Confirmation */}
      <ConfirmDialog
        open={bulkRevokeOpen}
        title="Revoke Selected Recipients?"
        message={`All ${selectedShareIds.length} selected recipient(s) will immediately lose access to this document across all future requests.`}
        confirmLabel={`Revoke Selected (${selectedShareIds.length})`}
        loading={bulkRevoking}
        onConfirm={confirmBulkRevoke}
        onCancel={() => !bulkRevoking && setBulkRevokeOpen(false)}
      />
    </div>
  );
}
