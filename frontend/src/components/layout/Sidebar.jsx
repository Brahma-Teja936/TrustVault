import { useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  Archive,
  Bell,
  FileText,
  Flag,
  History,
  Home,
  Settings,
  Share2,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { Avatar } from "../common/Avatar";
import { PROFILE_UPDATED_EVENT, profileService } from "../../services/profileService";

const PRIMARY_NAV = [
  { to: "/dashboard", label: "Dashboard", icon: Home },
  { to: "/documents", label: "My Documents", icon: FileText },
  { to: "/favourites", label: "Favourites", icon: Star },
  { to: "/shared-with-me", label: "Shared With Me", icon: Users },
  { to: "/shared-by-me", label: "Shared By Me", icon: Share2 },
  { to: "/upload", label: "Upload Document", icon: Upload },
  { to: "/archive", label: "Archive", icon: Archive },
  { to: "/deleted-documents", label: "Bin", icon: Trash2 },
  { to: "/spam", label: "Spam", icon: ShieldBan },
  { to: "/audit-logs", label: "Audit Logs", icon: History },
  { to: "/notifications", label: "Notifications", icon: Bell },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function Sidebar({ onCloseMobile }) {
  const { user, unreadNotifications } = useAuth();
  const navigate = useNavigate();
  const [photoDataUrl, setPhotoDataUrl] = useState(
    () => profileService.getLocalPreferences(user?.id).photoDataUrl || ""
  );

  useEffect(() => {
    setPhotoDataUrl(profileService.getLocalPreferences(user?.id).photoDataUrl || "");
  }, [user?.id]);

  useEffect(() => {
    const sync = () => {
      setPhotoDataUrl(profileService.getLocalPreferences(user?.id).photoDataUrl || "");
    };
    window.addEventListener(PROFILE_UPDATED_EVENT, sync);
    return () => window.removeEventListener(PROFILE_UPDATED_EVENT, sync);
  }, [user?.id]);

  const navLinkClass = ({ isActive }) =>
    `flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
      isActive
        ? "bg-[#F3F3F3] text-[#171717]"
        : "text-[#525252] hover:bg-[#F7F7F7] hover:text-[#171717]"
    }`;

  return (
    <div className="tv-sidebar flex h-full flex-col justify-between bg-white border-r border-[#EBEBEB] w-[240px] select-none">
      <div className="p-3">
        {/* Workspace Header (Screenshot 45) */}
        <div className="flex items-center justify-between px-1.5 py-2 mb-3">
          <button
            type="button"
            onClick={() => {
              navigate("/dashboard");
              onCloseMobile?.();
            }}
            className="flex items-center gap-2 text-left cursor-pointer"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#171717] text-white shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <span className="text-[13px] font-semibold text-[#171717] truncate">
              TrustVault
            </span>
          </button>

          <div className="flex items-center gap-1">
            {onCloseMobile && (
              <button
                type="button"
                onClick={onCloseMobile}
                className="lg:hidden rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3]"
                aria-label="Close sidebar"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* OVERVIEW Section (Dashboard first at top) */}
        <p className="px-2.5 mb-1.5 text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">
          Overview
        </p>
        <nav className="space-y-0.5" aria-label="Primary navigation">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={navLinkClass}
                onClick={() => onCloseMobile?.()}
              >
                <Icon className="w-4 h-4 shrink-0" strokeWidth={1.85} />
                <span className="flex-1">{item.label}</span>
                {item.to === "/notifications" && unreadNotifications > 0 && (
                  <span className="rounded-full bg-[#171717] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                    {unreadNotifications > 99 ? "99+" : unreadNotifications}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        {user?.role === "ADMIN" && (
          <div className="mt-5 pt-4 border-t border-[#F0F0F0] space-y-0.5">
            <p className="px-2.5 mb-1.5 text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">
              Administration
            </p>
            <NavLink
              to="/admin"
              className={navLinkClass}
              onClick={() => onCloseMobile?.()}
            >
              <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.85} />
              <span>Admin Console</span>
            </NavLink>
            <NavLink
              to="/admin/spam-reports"
              className={navLinkClass}
              onClick={() => onCloseMobile?.()}
            >
              <Flag className="w-4 h-4 shrink-0" strokeWidth={1.85} />
              <span>Spam &amp; Reports</span>
            </NavLink>
          </div>
        )}
      </div>

      {/* Bottom User Card (Three-dot menu removed; preserves username & profile navigation) */}
      <div className="p-3">
        <button
          type="button"
          onClick={() => {
            navigate("/profile");
            onCloseMobile?.();
          }}
          aria-label="Open user profile"
          className="w-full flex items-center gap-2.5 rounded-xl border border-[#EBEBEB] bg-white px-2.5 py-2 shadow-2xs hover:bg-[#FAFAFA] transition-colors text-left cursor-pointer"
        >
          <Avatar name={user?.full_name || user?.name} src={photoDataUrl} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[#171717] break-words whitespace-normal leading-snug">
              {user?.full_name || user?.name || user?.email}
            </p>
            <p className="text-[11px] text-[#737373] truncate">{user?.role || "USER"}</p>
          </div>
        </button>
      </div>
    </div>
  );
}
