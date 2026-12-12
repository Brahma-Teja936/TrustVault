import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCheck, RefreshCw } from "lucide-react";
import { notificationService } from "../../services/notificationService";
import { formatDateTime } from "../../utils/format";

export function NotificationDropdown({ open, onClose }) {
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);

  const loadNotifications = async () => {
    setLoading(true);
    try {
      const res = await notificationService.list(12);
      setItems(res?.notifications || []);
    } catch {
      // Keep previous list on transient network error
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      loadNotifications();
    }
  }, [open]);

  if (!open) return null;

  const handleItemClick = async (notif) => {
    if (!notif.is_read) {
      try {
        await notificationService.markAsRead(notif.id);
        setItems((prev) =>
          prev.map((n) => (n.id === notif.id ? { ...n, is_read: true } : n))
        );
      } catch {
        // Ignore transient mark-read failure before navigation
      }
    }
    onClose?.();
    if (notif.related_document_id) {
      navigate(`/documents/${notif.related_document_id}`);
    } else {
      navigate("/notifications");
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationService.markAllAsRead();
      setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    } catch {
      // Ignore transient mark-all failure
    }
  };

  return (
    <div
      role="region"
      aria-label="Recent notifications"
      className="absolute right-0 top-full mt-2 w-[calc(100vw-2rem)] sm:w-96 rounded-2xl border border-[#EBEBEB] bg-white shadow-xl z-50 overflow-hidden"
    >
      <div className="flex items-center justify-between border-b border-[#EBEBEB] px-4 py-3">
        <span className="text-sm font-semibold text-[#171717]">Notifications</span>
        <div className="flex items-center gap-2">
          {items.some((n) => !n.is_read) && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#2563EB] hover:bg-[#F5F5F5] cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Mark all read
            </button>
          )}
          <button
            type="button"
            onClick={loadNotifications}
            aria-label="Refresh notifications"
            className="rounded-md p-1 text-[#6B7280] hover:bg-[#F5F5F5] hover:text-[#171717] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="max-h-80 overflow-y-auto divide-y divide-[#F0F0F0]">
        {loading && items.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-[#6B7280]">
            Loading notifications...
          </p>
        ) : items.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-[#6B7280]">
            You have no notifications yet.
          </p>
        ) : (
          items.map((notif) => (
            <button
              key={notif.id}
              type="button"
              onClick={() => handleItemClick(notif)}
              className={`w-full px-4 py-3 text-left flex items-start gap-2.5 transition-colors hover:bg-[#FAFAFA] cursor-pointer ${
                !notif.is_read ? "bg-[#F0F6FB]/50" : ""
              }`}
            >
              <span
                className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
                  !notif.is_read ? "bg-[#2563EB]" : "bg-transparent"
                }`}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                {notif.title && (
                  <p className="text-xs font-semibold text-[#171717] truncate">
                    {notif.title}
                  </p>
                )}
                <p className="text-xs text-[#525252] line-clamp-2 leading-snug mt-0.5">
                  {notif.message}
                </p>
                <p className="text-[10px] text-[#737373] mt-1">
                  {formatDateTime(notif.created_at)}
                </p>
              </div>
            </button>
          ))
        )}
      </div>

      <div className="border-t border-[#EBEBEB] bg-[#FAFAFA] px-4 py-2.5 text-center">
        <button
          type="button"
          onClick={() => {
            onClose?.();
            navigate("/notifications");
          }}
          className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
        >
          View all notifications
        </button>
      </div>
    </div>
  );
}
