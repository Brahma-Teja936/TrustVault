import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, Check, CheckCheck, ExternalLink } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { notificationService } from "../services/notificationService";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { EmptyState } from "../components/common/EmptyState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { extractErrorMessage, formatDateTime } from "../utils/format";

export function Notifications() {
  const { user } = useAuth();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await notificationService.list(user?.id);
      setItems(list);
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to load notifications."));
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    load();
  }, [load]);

  const unreadCount = items.filter((n) => !n.read).length;

  const handleMarkRead = (id) => {
    notificationService.markAsRead(id);
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  };

  const handleMarkAllRead = () => {
    notificationService.markAllAsRead(items);
    setItems((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader
        title="Notifications"
        description={`Sharing, document access, and revocation activity (${unreadCount} unread).`}
        actions={
          unreadCount > 0 ? (
            <Button variant="outline" size="sm" onClick={handleMarkAllRead}>
              <CheckCheck className="w-4 h-4" />
              Mark all as read
            </Button>
          ) : undefined
        }
      />

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="You're all caught up"
          description="Notifications appear here when documents are shared, viewed, downloaded, or revoked."
        />
      ) : (
        <div className="space-y-2.5">
          {items.map((n) => (
            <div
              key={n.id}
              className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                n.read
                  ? "border-[#EBEBEB] bg-white"
                  : "border-[#B6D4EF] bg-[#F0F6FB]/50"
              }`}
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  {!n.read && <span className="h-2 w-2 rounded-full bg-[#2563EB] shrink-0" />}
                  <span className="rounded-md bg-[#F5F5F5] border border-[#E5E5E5] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#525252]">
                    {n.category}
                  </span>
                  <span className="text-[11px] text-[#737373]">{formatDateTime(n.timestamp)}</span>
                </div>
                <p className="text-sm font-semibold text-[#171717]">{n.title}</p>
                <p className="text-xs text-[#6B7280]">{n.description}</p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {n.documentId && (
                  <Link to={`/documents/${n.documentId}`}>
                    <Button variant="outline" size="sm">
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open
                    </Button>
                  </Link>
                )}
                {!n.read && (
                  <Button variant="soft" size="sm" onClick={() => handleMarkRead(n.id)}>
                    <Check className="w-3.5 h-3.5" />
                    Mark read
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
