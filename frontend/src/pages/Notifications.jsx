import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bell,
  Check,
  CheckCheck,
  ExternalLink,
  MailOpen,
  Trash2,
} from "lucide-react";
import { notificationService } from "../services/notificationService";
import { documentService } from "../services/documentService";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { SearchFilterBar } from "../components/common/SearchFilterBar";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { EmptyState } from "../components/common/EmptyState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { extractErrorMessage, formatDateTime } from "../utils/format";

const FILTER_TABS = [
  { id: "ALL", label: "All" },
  { id: "UNREAD", label: "Unread" },
  { id: "READ", label: "Read" },
  { id: "Documents", label: "Documents" },
  { id: "Sharing", label: "Sharing" },
  { id: "Account Security", label: "Account Security" },
  { id: "Security Alerts", label: "Security Alerts" },
];

const CATEGORY_BADGE_CLASS = {
  Sharing: "bg-[#FFF2F0] text-rose-800 border-[#F1C5D8]",
  Documents: "bg-[#FBF8E9] text-amber-900 border-[#F5DF91]",
  "Account Security": "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]",
  "Security Alerts": "bg-rose-50 text-rose-700 border-rose-200",
};

export function Notifications() {
  const navigate = useNavigate();
  const toast = useToast();

  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeFilter, setActiveFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("newest");
  const [selectedIds, setSelectedIds] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmMode, setConfirmMode] = useState(null); // "bulk" | "clearRead" | "deleteAll"
  const [navCheckingId, setNavCheckingId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { notifications, unreadCount: unread } = await notificationService.list(100);
      setItems(notifications);
      setUnreadCount(unread);
      setSelectedIds([]);
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to load notifications."));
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
      .filter((n) => {
        if (activeFilter === "UNREAD" && n.is_read) return false;
        if (activeFilter === "READ" && !n.is_read) return false;
        if (
          ["Documents", "Sharing", "Account Security", "Security Alerts"].includes(activeFilter) &&
          n.category !== activeFilter
        ) {
          return false;
        }
        if (q) {
          const hay = `${n.title || ""} ${n.message || ""} ${n.category || ""} ${n.actor_name || ""} ${n.type || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const diff = new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
        return sortBy === "oldest" ? diff : -diff;
      });
  }, [items, activeFilter, search, sortBy]);

  const readCount = items.filter((n) => n.is_read).length;
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((n) => selectedIds.includes(n.id));

  const toggleSelect = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filtered.map((n) => n.id));
    }
  };

  const handleToggleRead = async (n) => {
    setBusyId(n.id);
    try {
      if (n.is_read) {
        const res = await notificationService.markAsUnread(n.id);
        setItems((prev) =>
          prev.map((item) => (item.id === n.id ? { ...item, is_read: false } : item))
        );
        if (typeof res.unreadCount === "number") setUnreadCount(res.unreadCount);
      } else {
        const res = await notificationService.markAsRead(n.id);
        setItems((prev) =>
          prev.map((item) => (item.id === n.id ? { ...item, is_read: true } : item))
        );
        if (typeof res.unreadCount === "number") setUnreadCount(res.unreadCount);
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to update notification status."));
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    setBulkBusy(true);
    try {
      await notificationService.markAllAsRead();
      setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadCount(0);
      toast.success("All notifications marked as read.");
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to mark all notifications as read."));
    } finally {
      setBulkBusy(false);
    }
  };

  const handleDeleteSingle = async (n) => {
    setBusyId(n.id);
    try {
      const res = await notificationService.remove(n.id);
      setItems((prev) => prev.filter((item) => item.id !== n.id));
      setSelectedIds((prev) => prev.filter((id) => id !== n.id));
      if (typeof res?.unread_count === "number") setUnreadCount(res.unread_count);
      toast.success("Notification deleted. Permanent audit records remain unchanged.");
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to delete notification."));
    } finally {
      setBusyId(null);
    }
  };

  const executeConfirmedAction = async () => {
    setBulkBusy(true);
    try {
      if (confirmMode === "bulk") {
        const res = await notificationService.bulkDelete(selectedIds);
        const removedSet = new Set(selectedIds);
        setItems((prev) => prev.filter((item) => !removedSet.has(item.id)));
        setSelectedIds([]);
        if (typeof res?.unread_count === "number") setUnreadCount(res.unread_count);
        toast.success(`Deleted ${res?.deleted_count || 0} notification(s).`);
      } else if (confirmMode === "clearRead") {
        const res = await notificationService.clearRead();
        setItems((prev) => prev.filter((item) => !item.is_read));
        setSelectedIds([]);
        if (typeof res?.unread_count === "number") setUnreadCount(res.unread_count);
        toast.success(`Cleared ${res?.deleted_count || 0} read notification(s).`);
      } else if (confirmMode === "deleteAll") {
        await notificationService.clearAll();
        setItems([]);
        setSelectedIds([]);
        setUnreadCount(0);
        toast.success("All your notifications were deleted.");
      }
      setConfirmMode(null);
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to delete notifications."));
    } finally {
      setBulkBusy(false);
    }
  };

  const handleNavigate = async (n) => {
    const targetPath = n.action_path || "/notifications";
    const docDetailMatch = /^\/documents\/([a-f0-9]{24})$/i.exec(targetPath);
    if (docDetailMatch) {
      setNavCheckingId(n.id);
      try {
        await documentService.getMetadata(docDetailMatch[1]);
        navigate(targetPath);
      } catch {
        toast.error(
          "This document is no longer available to you (access was revoked or the file was deleted)."
        );
      } finally {
        setNavCheckingId(null);
      }
      return;
    }

    if (n.type === "SECURITY_QUESTIONS_CONFIGURED" || n.type === "SECURITY_QUESTIONS_UPDATED" || n.type === "PASSWORD_CHANGED" || n.type === "PASSWORD_RESET_COMPLETED" || n.type === "PASSWORD_RECOVERY_LOCKED") {
      navigate("/profile", { state: { initialTab: "security" } });
      return;
    }
    navigate(targetPath);
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  const confirmDialogConfig = {
    bulk: {
      title: `Delete ${selectedIds.length} selected notification(s)?`,
      description:
        "Selected notifications will be removed from your inbox. Permanent security audit logs and document permissions are never affected.",
      confirmLabel: "Delete Selected",
    },
    clearRead: {
      title: `Clear ${readCount} read notification(s)?`,
      description:
        "All notifications marked as read will be removed from your inbox. Security audit records remain intact and append-only.",
      confirmLabel: "Clear Read",
    },
    deleteAll: {
      title: "Delete all notifications?",
      description:
        "This removes all notifications from your inbox. Audit log history, document storage, and sharing permissions remain untouched.",
      confirmLabel: "Delete All",
    },
  }[confirmMode];

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader
        title="Notifications"
        description={`Account security, sharing, and document updates (${unreadCount} unread). Deleting notifications never alters audit logs.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {unreadCount > 0 && (
              <Button variant="outline" size="sm" disabled={bulkBusy} onClick={handleMarkAllRead}>
                <CheckCheck className="w-4 h-4" />
                Mark all read
              </Button>
            )}
            {readCount > 0 && (
              <Button
                variant="outline"
                size="sm"
                disabled={bulkBusy}
                onClick={() => setConfirmMode("clearRead")}
              >
                Clear read ({readCount})
              </Button>
            )}
            {items.length > 0 && (
              <Button
                variant="dangerSoft"
                size="sm"
                disabled={bulkBusy}
                onClick={() => setConfirmMode("deleteAll")}
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete all
              </Button>
            )}
          </div>
        }
      />

      {/* Category & Status Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {FILTER_TABS.map((tab) => {
          const active = activeFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveFilter(tab.id);
                setSelectedIds([]);
              }}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer border ${
                active
                  ? "bg-[#171717] text-white border-[#171717]"
                  : "bg-white text-[#525252] border-[#E5E5E5] hover:bg-[#FAFAFA] hover:text-[#171717]"
              }`}
            >
              {tab.label}
              {tab.id === "UNREAD" && unreadCount > 0 ? ` (${unreadCount})` : ""}
            </button>
          );
        })}
      </div>

      <SearchFilterBar
        searchValue={search}
        onSearchChange={(val) => {
          setSearch(val);
          setSelectedIds([]);
        }}
        searchPlaceholder="Search notifications by title, document, or message..."
        filters={[
          {
            key: "sort",
            label: "Sort order",
            value: sortBy,
            onChange: setSortBy,
            options: [
              { value: "newest", label: "Newest first" },
              { value: "oldest", label: "Oldest first" },
            ],
          },
        ]}
      />

      {filtered.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EBEBEB] bg-white px-4 py-2.5 text-xs">
          <label className="flex items-center gap-2 font-medium text-[#171717] cursor-pointer">
            <input
              type="checkbox"
              aria-label="Select all visible notifications"
              checked={allFilteredSelected}
              onChange={toggleSelectAllFiltered}
              className="h-4 w-4 accent-[#171717] rounded"
            />
            Select all visible ({filtered.length})
          </label>
          {selectedIds.length > 0 && (
            <Button
              variant="dangerSoft"
              size="sm"
              disabled={bulkBusy}
              onClick={() => setConfirmMode("bulk")}
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Selected ({selectedIds.length})
            </Button>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={items.length === 0 ? "You're all caught up" : "No matching notifications"}
          description={
            items.length === 0
              ? "Notifications appear here when documents are shared, accessed, or security settings change."
              : "Try changing your search query or selected filter."
          }
        />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((n) => {
            const catClass =
              CATEGORY_BADGE_CLASS[n.category] || "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]";
            const canNavigate = Boolean(n.action_path && n.action_path !== "/notifications");
            return (
              <div
                key={n.id}
                className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                  n.is_read
                    ? "border-[#EBEBEB] bg-white"
                    : "border-[#B6D4EF] bg-[#F0F6FB]/50"
                }`}
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <input
                    type="checkbox"
                    aria-label={`Select notification ${n.title}`}
                    checked={selectedIds.includes(n.id)}
                    onChange={() => toggleSelect(n.id)}
                    className="mt-1 h-4 w-4 accent-[#171717] rounded shrink-0"
                  />
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {!n.is_read && <span className="h-2 w-2 rounded-full bg-[#2563EB] shrink-0" />}
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${catClass}`}
                      >
                        {n.category}
                      </span>
                      <span className="text-[11px] text-[#737373]">
                        {formatDateTime(n.created_at)}
                      </span>
                      {n.actor_name && (
                        <span className="text-[11px] text-[#525252]">· {n.actor_name}</span>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-[#171717] break-words">{n.title}</p>
                    <p className="text-xs text-[#6B7280] break-words">{n.message}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0 pl-7 sm:pl-0">
                  {canNavigate && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={navCheckingId === n.id}
                      onClick={() => handleNavigate(n)}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {navCheckingId === n.id ? "Checking..." : "Open"}
                    </Button>
                  )}
                  <Button
                    variant="soft"
                    size="sm"
                    disabled={busyId === n.id}
                    onClick={() => handleToggleRead(n)}
                  >
                    {n.is_read ? (
                      <>
                        <MailOpen className="w-3.5 h-3.5" />
                        Mark unread
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Mark read
                      </>
                    )}
                  </Button>
                  <Button
                    variant="dangerSoft"
                    size="sm"
                    disabled={busyId === n.id}
                    aria-label={`Delete notification ${n.title}`}
                    onClick={() => handleDeleteSingle(n)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmMode)}
        title={confirmDialogConfig?.title || "Confirm"}
        description={confirmDialogConfig?.description || ""}
        confirmLabel={confirmDialogConfig?.confirmLabel || "Confirm"}
        loading={bulkBusy}
        onCancel={() => !bulkBusy && setConfirmMode(null)}
        onConfirm={executeConfirmedAction}
      />
    </div>
  );
}
