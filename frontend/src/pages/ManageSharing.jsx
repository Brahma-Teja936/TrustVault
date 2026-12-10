import { useCallback, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Ban, Search, Share2, Users } from "lucide-react";
import { documentService } from "../services/documentService";
import { sharingService } from "../services/sharingService";
import { useToast } from "../context/ToastContext";
import { shareSchema } from "../schemas/validationSchemas";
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
  const [suggestions, setSuggestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revoking, setRevoking] = useState(false);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(shareSchema),
    defaultValues: { email: "", permission: "VIEW" },
  });

  const emailInput = watch("email");
  const selectedPerm = watch("permission");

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
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to load document sharing settings."));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const trimmed = (emailInput || "").trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const users = await sharingService.searchUsers(trimmed);
        setSuggestions(users);
      } catch {
        setSuggestions([]);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [emailInput]);

  const onGrantAccess = async (values) => {
    try {
      await sharingService.shareDocument(id, values);
      toast.success(`Granted ${values.permission} access to ${values.email}`);
      reset({ email: "", permission: values.permission });
      setSuggestions([]);
      await load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to share document."));
    }
  };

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

  if (loading) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link to={`/documents/${id}`} className="rounded-lg p-1.5 text-[#525252] hover:bg-white border border-transparent hover:border-[#EBEBEB]">
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div>
          <h1 className="text-2xl font-semibold text-[#171717] tracking-tight">Manage Sharing & Permissions</h1>
          <p className="text-sm text-[#6B7280]">{doc?.original_filename || "Confidential document"}</p>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Grant Access Panel */}
      <form
        onSubmit={handleSubmit(onGrantAccess)}
        className="rounded-2xl border border-[#EBEBEB] bg-white p-6 shadow-2xs space-y-5"
      >
        <h2 className="text-sm font-semibold text-[#171717]">Grant Access to Colleague</h2>

        <div>
          <label htmlFor="share-email" className="block text-[13px] font-medium text-[#171717] mb-1.5">
            Select registered recipient
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              id="share-email"
              type="email"
              placeholder="Search colleague by email (min 3 chars)..."
              className="w-full rounded-lg border border-[#E2E2E2] bg-white pl-10 pr-3.5 py-2.5 text-sm text-[#171717] focus:border-[#171717] focus:outline-none"
              {...register("email")}
            />
          </div>
          {errors.email && <p className="mt-1 text-xs text-rose-600">{errors.email.message}</p>}

          {suggestions.length > 0 && (
            <ul className="mt-1.5 divide-y divide-[#F0F0F0] rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] overflow-hidden">
              {suggestions.map((u) => (
                <li key={u.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setValue("email", u.email, { shouldValidate: true });
                      setSuggestions([]);
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs hover:bg-[#EFEFEF] flex items-center justify-between cursor-pointer"
                  >
                    <span className="font-medium text-[#171717]">{u.name}</span>
                    <span className="text-[#6B7280]">{u.email}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label
            className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${
              selectedPerm === "VIEW"
                ? "border-[#171717] bg-[#F0F6FB]"
                : "border-[#E5E5E5] hover:border-[#CFCFCF]"
            }`}
          >
            <input type="radio" value="VIEW" className="sr-only" {...register("permission")} />
            <p className="text-sm font-semibold text-[#171717]">VIEW Permission</p>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Recipient can view safely through the backend; downloads are blocked (403).
            </p>
          </label>

          <label
            className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${
              selectedPerm === "DOWNLOAD"
                ? "border-[#171717] bg-[#FBF8E9]"
                : "border-[#E5E5E5] hover:border-[#CFCFCF]"
            }`}
          >
            <input type="radio" value="DOWNLOAD" className="sr-only" {...register("permission")} />
            <p className="text-sm font-semibold text-[#171717]">DOWNLOAD Permission</p>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Recipient can view and download copies through the backend.
            </p>
          </label>
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={isSubmitting}>
            <Share2 className="w-4 h-4" />
            {isSubmitting ? "Granting..." : "Grant Access"}
          </Button>
        </div>
      </form>

      {/* Existing Shares List */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-[#171717]">Existing Shares ({shares.length})</h2>
        {shares.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No recipients yet"
            description="This document is currently private. Use the form above to share it with a colleague."
          />
        ) : (
          <div className="rounded-2xl border border-[#EBEBEB] bg-white overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#EBEBEB] text-sm">
                <thead className="bg-[#FAFAFA] text-left text-[11px] font-semibold uppercase tracking-wider text-[#737373]">
                  <tr>
                    <th className="px-5 py-3">Recipient</th>
                    <th className="px-5 py-3">Permission</th>
                    <th className="px-5 py-3">Access Status</th>
                    <th className="px-5 py-3">Date Shared</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F2F2]">
                  {shares.map((share) => (
                    <tr key={share.id} className="hover:bg-[#FAFAFA]">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={share.recipient?.name || share.recipient?.email} size="sm" />
                          <div>
                            <p className="font-medium text-[#171717]">{share.recipient?.name}</p>
                            <p className="text-xs text-[#6B7280]">{share.recipient?.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        {share.status === "ACTIVE" ? (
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
                        {share.status === "ACTIVE" ? (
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
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Exact Confirmation Modal per Section 5 Page 11 */}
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
