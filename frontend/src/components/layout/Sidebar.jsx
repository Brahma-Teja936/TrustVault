import { NavLink, useNavigate } from "react-router-dom";
import {
  Bell,
  FileText,
  History,
  Home,
  LogOut,
  MoreHorizontal,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
  User,
  UserPen,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { Avatar } from "../common/Avatar";
import { DropdownMenu } from "../common/DropdownMenu";
import { profileService } from "../../services/profileService";

const PRIMARY_NAV = [
  { to: "/dashboard", label: "Dashboard", icon: Home },
  { to: "/documents", label: "My Documents", icon: FileText },
  { to: "/favourites", label: "Favourites", icon: Star },
  { to: "/shared-with-me", label: "Shared With Me", icon: Users },
  { to: "/shared-by-me", label: "Shared By Me", icon: Share2 },
  { to: "/upload", label: "Upload Document", icon: Upload },
  { to: "/deleted-documents", label: "Deleted Documents", icon: Trash2 },
  { to: "/audit-logs", label: "Audit Logs", icon: History },
  { to: "/notifications", label: "Notifications", icon: Bell },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function Sidebar({ onCloseMobile }) {
  const { user, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const prefs = profileService.getLocalPreferences(user?.id);

  const handleLogout = async () => {
    await logout();
    toast.info("Signed out of TrustVault.");
    navigate("/login");
  };

  const navLinkClass = ({ isActive }) =>
    `flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
      isActive
        ? "bg-[#F3F3F3] text-[#171717]"
        : "text-[#525252] hover:bg-[#F7F7F7] hover:text-[#171717]"
    }`;

  return (
    <div className="flex h-full flex-col justify-between bg-white border-r border-[#EBEBEB] w-[240px] select-none">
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
            <button
              type="button"
              onClick={() => {
                navigate("/profile");
                onCloseMobile?.();
              }}
              title="Quick Edit Profile"
              aria-label="Quick Edit Profile"
              className="rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3] hover:text-[#171717] cursor-pointer"
            >
              <UserPen className="w-4 h-4" />
            </button>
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

        {/* Navigation Links */}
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
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        {user?.role === "ADMIN" && (
          <div className="mt-5 pt-4 border-t border-[#F0F0F0]">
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
          </div>
        )}
      </div>

      {/* Bottom User Card (Screenshot 45 & 46) */}
      <div className="p-3">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#EBEBEB] bg-white px-2.5 py-2 shadow-2xs">
          <button
            type="button"
            onClick={() => {
              navigate("/profile");
              onCloseMobile?.();
            }}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            <Avatar name={user?.full_name || user?.name} src={prefs.photoDataUrl} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[#171717] break-words whitespace-normal leading-snug">
                {user?.full_name || user?.name || user?.email}
              </p>
              <p className="text-[11px] text-[#737373] truncate">{user?.role || "USER"}</p>
            </div>
          </button>

          <DropdownMenu
            trigger={<MoreHorizontal className="w-4 h-4 text-[#525252]" />}
            items={[
              {
                label: "Profile",
                icon: User,
                onClick: () => {
                  navigate("/profile");
                  onCloseMobile?.();
                },
              },
              {
                label: "Settings",
                icon: Settings,
                onClick: () => {
                  navigate("/settings");
                  onCloseMobile?.();
                },
              },
              {
                label: "Sign out",
                icon: LogOut,
                danger: true,
                onClick: handleLogout,
              },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
