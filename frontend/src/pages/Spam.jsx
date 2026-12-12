import { useCallback, useEffect, useState } from "react";
import { RotateCcw, Search, ShieldBan, ShieldCheck, Trash2, UserCheck, X } from "lucide-react";
import { spamService } from "../services/spamService";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { EmptyState } from "../components/common/EmptyState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { extractErrorMessage, formatBytes, formatDateTime } from "../utils/format";

export function Spam() {
  const toast = useToast();
  const [items, setItems] = useState([]);
  const [blockedUsers, setBlockedUsers] = useState([]);
  const [myReports, setMyReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  const [restoreTarget, setRestoreTarget] = useState(null);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [acting, setActing] = useState(false);

  const load = useCallback(async (q = "") => {
    setLoading(true);
    setError("");
    try {
      const [spamList, blockedList, reportsList] = await Promise.all([
        spamService.listSpam(q),
        spamService.listBlockedUsers(),
        spamService.listMyReports(),
      ]);
      setItems(spamList);
      setBlockedUsers(blockedList);
      setMyReports(reportsList);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load Spam folder."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      load(search);
    }, 220);
    return () => clearTimeout(timer);
  }, [search, load]);

  const confirmRestore = async () => {
    if (!restoreTarget) return;
    setActing(true);
    try {
      const res = await spamService.restoreFromSpam(restoreTarget.id);
      toast.success(res?.message || "Document restored from Spam.");
      setRestoreTarget(null);
      await load(search);
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to restore document from Spam."));
    } finally {
      setActing(false);
    }
  };

  const confirmRemove = async () => {
    if (!removeTarget) return;
    setActing(true);
    try {
      await spamService.removeFromSpam(removeTarget.id);
      toast.success("Removed from your Spam listing.");
      setRemoveTarget(null);
      await load(search);
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to remove item from Spam."));
    } finally {
      setActing(false);
    }
  };

  const handleUnblock = async (entry) => {
    try {
      await spamService.unblockUser(entry.blocked_user_id);
      toast.success(`Unblocked ${entry.blocked_user?.email || "user"}.`);
      await load(search);
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to unblock user."));
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Spam"
        description="Recipient-specific spam items hidden from your Received Documents. Restoring returns access only if the sender's sharing permission is still active."
      />

      {/* Search within Spam */}
      <div className="rounded-xl border border-[#EBEBEB] bg-white p-3.5">
        <div className="relative">
          <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search spam by document name, sender, or reason..."
            className="w-full rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] pl-9 pr-9 py-2 text-sm text-[#171717] placeholder:text-[#9CA3AF] focus:bg-white focus:border-[#2563EB] focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear spam search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#171717] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title={search ? "No matching spam items" : "Your Spam folder is empty"}
          description={
            search
              ? "No spam entries match your search query."
              : "Received documents you report as spam appear here and stay isolated from your Shared With Me view."
          }
          action={
            search ? (
              <Button variant="outline" size="sm" onClick={() => setSearch("")}>
                Clear search
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="rounded-2xl border border-[#EBEBEB] bg-white overflow-hidden shadow-2xs">
          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full divide-y divide-[#EBEBEB] text-sm">
              <thead className="bg-[#FAFAFA] text-left text-[11px] font-semibold uppercase tracking-wider text-[#737373]">
                <tr>
                  <th className="px-5 py-3">Document</th>
                  <th className="px-5 py-3">Original Sender</th>
                  <th className="px-5 py-3">Dates</th>
                  <th className="px-5 py-3">Reason</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F2F2]">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-[#FAFAFA]">
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-[#171717] break-words">{item.document_name}</p>
                      <p className="text-[11px] text-[#737373] uppercase">
                        {item.file_extension?.replace(".", "") || "FILE"} · {formatBytes(item.file_size)}
                      </p>
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="text-sm font-medium text-[#171717]">{item.sender?.name || "Unknown"}</p>
                      <p className="text-xs text-[#6B7280]">{item.sender?.email || ""}</p>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#6B7280] space-y-0.5">
                      {item.received_at && <p>Received: {formatDateTime(item.received_at)}</p>}
                      <p>Marked spam: {formatDateTime(item.marked_spam_at)}</p>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                        {item.reason}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-2">
                        <Button variant="outline" size="sm" onClick={() => setRestoreTarget(item)}>
                          <RotateCcw className="w-3.5 h-3.5" />
                          Restore from Spam
                        </Button>
                        <Button variant="dangerSoft" size="sm" onClick={() => setRemoveTarget(item)}>
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove from Spam
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-[#EBEBEB]">
            {items.map((item) => (
              <div key={item.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-sm text-[#171717] break-words">{item.document_name}</p>
                    <p className="text-[11px] text-[#737373] uppercase">
                      {item.file_extension?.replace(".", "")} · {formatBytes(item.file_size)}
                    </p>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-800 shrink-0">
                    {item.reason}
                  </span>
                </div>
                <p className="text-xs text-[#6B7280]">
                  Sender: {item.sender?.name} ({item.sender?.email})
                </p>
                <p className="text-[11px] text-[#737373]">
                  Marked spam: {formatDateTime(item.marked_spam_at)}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button variant="outline" size="sm" className="flex-1" onClick={() => setRestoreTarget(item)}>
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore from Spam
                  </Button>
                  <Button variant="dangerSoft" size="sm" onClick={() => setRemoveTarget(item)}>
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Blocked Senders & Submitted Reports Summary */}
      {(blockedUsers.length > 0 || myReports.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-2xl border border-[#EBEBEB] bg-white p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#171717] flex items-center gap-2">
              <ShieldBan className="w-4 h-4 text-[#525252]" />
              Blocked Senders ({blockedUsers.length})
            </h2>
            {blockedUsers.length === 0 ? (
              <p className="text-xs text-[#6B7280]">No users blocked from sending you new shares.</p>
            ) : (
              <div className="divide-y divide-[#F2F2F2]">
                {blockedUsers.map((entry) => (
                  <div key={entry.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#171717] truncate">
                        {entry.blocked_user?.name}
                      </p>
                      <p className="text-[11px] text-[#6B7280] truncate">{entry.blocked_user?.email}</p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => handleUnblock(entry)}>
                      <UserCheck className="w-3.5 h-3.5" />
                      Unblock
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-[#EBEBEB] bg-white p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#171717]">
              My Submitted User Reports ({myReports.length})
            </h2>
            {myReports.length === 0 ? (
              <p className="text-xs text-[#6B7280]">You have not submitted any user reports.</p>
            ) : (
              <div className="divide-y divide-[#F2F2F2]">
                {myReports.slice(0, 5).map((r) => (
                  <div key={r.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#171717] truncate">
                        {r.reported_user?.email || "User"} · {r.reason}
                      </p>
                      <p className="text-[11px] text-[#6B7280]">{formatDateTime(r.created_at)}</p>
                    </div>
                    <span className="rounded-full border border-[#EBEBEB] bg-[#FAFAFA] px-2.5 py-0.5 text-[11px] font-medium uppercase text-[#525252]">
                      {r.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title="Restore from Spam?"
        message={`Restoring "${restoreTarget?.document_name}" removes your personal spam classification and returns it to Shared With Me only if the sender's sharing permission is still active.`}
        confirmLabel="Restore from Spam"
        loading={acting}
        onCancel={() => !acting && setRestoreTarget(null)}
        onConfirm={confirmRestore}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="Remove from Spam?"
        message={`Remove "${removeTarget?.document_name}" from your personal Spam listing? The original file and sender data remain untouched.`}
        confirmLabel="Remove from Spam"
        confirmVariant="danger"
        loading={acting}
        onCancel={() => !acting && setRemoveTarget(null)}
        onConfirm={confirmRemove}
      />
    </div>
  );
}
