import { Bell, LogOut, Settings, UserRound } from "lucide-react";
import { Avatar } from "../common/Avatar";
import { StatusBadge } from "../common/Badges";

export function ProfileDropdown({
  open,
  user,
  photoUrl,
  unreadNotifications,
  onOpenProfileModal,
  onNavigateNotifications,
  onNavigateSettings,
  onRequestSignOut,
}) {
  if (!open || !user) return null;

  const displayName = user.full_name || user.name || user.email || "User";

  return (
    <div
      role="menu"
      aria-label="User profile menu"
      className="absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#EBEBEB] bg-white shadow-xl z-50 overflow-hidden"
    >
      {/* Top User Information Section */}
      <div className="border-b border-[#EBEBEB] bg-[#FAFAFA] p-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenProfileModal}
            aria-label="View enlarged profile information"
            className="rounded-full focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 hover:opacity-90 transition-opacity cursor-pointer shrink-0"
          >
            <Avatar name={displayName} src={photoUrl} size="md" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-[#171717] truncate">
              {displayName}
            </p>
            <p className="text-xs text-[#6B7280] truncate">{user.email}</p>
            <div className="mt-1.5">
              <StatusBadge status={user.is_active} />
            </div>
          </div>
        </div>
      </div>

      {/* Quick Shortcuts */}
      <div className="p-1.5 space-y-0.5">
        <button
          type="button"
          role="menuitem"
          onClick={onOpenProfileModal}
          className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#171717] hover:bg-[#F5F5F5] transition-colors cursor-pointer"
        >
          <UserRound className="w-4 h-4 text-[#525252]" />
          <span className="flex-1 text-left">My Profile</span>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={onNavigateNotifications}
          className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#171717] hover:bg-[#F5F5F5] transition-colors cursor-pointer"
        >
          <Bell className="w-4 h-4 text-[#525252]" />
          <span className="flex-1 text-left">Notifications</span>
          {unreadNotifications > 0 && (
            <span className="rounded-full bg-[#2563EB] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
              {unreadNotifications > 99 ? "99+" : unreadNotifications}
            </span>
          )}
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={onNavigateSettings}
          className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#171717] hover:bg-[#F5F5F5] transition-colors cursor-pointer"
        >
          <Settings className="w-4 h-4 text-[#525252]" />
          <span className="flex-1 text-left">Settings</span>
        </button>

        <div className="my-1 border-t border-[#F0F0F0]" />

        <button
          type="button"
          role="menuitem"
          onClick={onRequestSignOut}
          className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span className="flex-1 text-left">Sign Out</span>
        </button>
      </div>
    </div>
  );
}
