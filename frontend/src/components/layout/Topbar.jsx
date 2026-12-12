import { Bell, Menu, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";

export function Topbar({ onOpenMobile }) {
  const { unreadNotifications } = useAuth();

  return (
    <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between border-b border-[#EBEBEB] bg-white px-4 py-3">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenMobile}
          className="rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3]"
          aria-label="Open navigation"
        >
          <Menu className="w-5 h-5" />
        </button>
        <Link to="/dashboard" className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#171717] text-white">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <span className="text-sm font-semibold text-[#171717]">TrustVault</span>
        </Link>
      </div>

      <Link
        to="/notifications"
        className="relative rounded-lg p-2 text-[#525252] hover:bg-[#F3F3F3]"
        aria-label="Notifications"
      >
        <Bell className="w-4 h-4" />
        {unreadNotifications > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#171717] px-1 text-[9px] font-semibold text-white">
            {unreadNotifications > 99 ? "99+" : unreadNotifications}
          </span>
        )}
      </Link>
    </header>
  );
}
