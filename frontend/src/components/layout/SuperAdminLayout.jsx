import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Activity,
  BarChart3,
  Bell,
  Clock,
  Database,
  FileBarChart2,
  Flag,
  HardDrive,
  HeartPulse,
  History,
  LockKeyhole,
  LogOut,
  Menu,
  Moon,
  RotateCcw,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sun,
  Monitor,
  Trash2,
  UserCheck,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { useToast } from "../../context/ToastContext";
import { superAdminService } from "../../services/superAdminService";
import { Avatar } from "../common/Avatar";
import { ConfirmDialog } from "../common/ConfirmDialog";

const NAV_GROUPS = [
  {
    title: "OVERVIEW",
    items: [
      { to: "/super-admin", label: "Dashboard", icon: BarChart3, end: true },
      { to: "/super-admin/analytics", label: "Analytics & Reports", icon: FileBarChart2 },
    ],
  },
  {
    title: "USER MANAGEMENT",
    items: [
      { to: "/super-admin/users", label: "Users", icon: Users },
      { to: "/super-admin/account-status", label: "Account Status", icon: UserCheck },
      { to: "/super-admin/recovery", label: "Account Recovery", icon: RotateCcw },
    ],
  },
  {
    title: "DOCUMENT MANAGEMENT",
    items: [
      { to: "/super-admin/documents", label: "Document Statistics", icon: HardDrive },
      { to: "/super-admin/sharing", label: "Sharing Activity", icon: Share2 },
      { to: "/super-admin/reports", label: "Spam & Reports", icon: Flag },
      { to: "/super-admin/deleted-retention", label: "Deleted & Retention", icon: Trash2 },
    ],
  },
  {
    title: "SECURITY & AUDIT",
    items: [
      { to: "/super-admin/security", label: "Security Monitoring", icon: ShieldAlert },
      { to: "/super-admin/incidents", label: "Incident Center", icon: LockKeyhole },
      { to: "/super-admin/audit-logs", label: "Audit Logs", icon: History },
      { to: "/super-admin/activity", label: "Admin Activity", icon: Clock },
      { to: "/super-admin/policies", label: "Policy & Access", icon: Sliders },
    ],
  },
  {
    title: "SYSTEM MANAGEMENT",
    items: [
      { to: "/super-admin/health", label: "System Health", icon: HeartPulse },
      { to: "/super-admin/performance", label: "API & Performance", icon: Activity },
      { to: "/super-admin/backups", label: "Backups & Recovery", icon: Database },
    ],
  },
  {
    title: "ADMINISTRATION",
    items: [
      { to: "/super-admin/notifications", label: "Notifications", icon: Bell },
      { to: "/super-admin/settings", label: "Admin Settings", icon: Settings },
      { to: "/super-admin/profile", label: "Admin Profile", icon: UserCog },
    ],
  },
];

function SuperAdminSidebar({ onCloseMobile, unreadCount }) {
  const { user } = useAuth();
  const navigate = useNavigate();

  const linkCls = ({ isActive }) =>
    `flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium transition-colors ${
      isActive
        ? "bg-[#EAF2FF] text-[#2563EB] font-semibold"
        : "text-[#525252] hover:bg-[#F5F7FA] hover:text-[#171717]"
    }`;

  return (
    <div className="tv-sidebar flex h-full flex-col bg-white border-r border-[#EBEBEB] w-[258px] select-none">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-[#F0F0F0] shrink-0">
        <button
          type="button"
          onClick={() => {
            navigate("/super-admin");
            onCloseMobile?.();
          }}
          className="flex items-center gap-2.5 text-left cursor-pointer"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#2563EB] text-white shrink-0 shadow-2xs">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <span className="block text-[13px] font-bold tracking-tight text-[#171717] leading-none">
              TrustVault
            </span>
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#2563EB] mt-1 leading-none">
              Super Admin
            </span>
          </div>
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

      {/* Scrollable 6-group Navigation (20 Sections) */}
      <nav aria-label="Super Admin Navigation" className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.title}>
            <p className="px-2.5 mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
              {group.title}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isNotif = item.to === "/super-admin/notifications";
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={Boolean(item.end)}
                    className={linkCls}
                    onClick={() => onCloseMobile?.()}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {isNotif && unreadCount > 0 && (
                      <span className="ml-auto inline-flex min-w-[18px] items-center justify-center rounded-full bg-[#2563EB] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom Profile Card */}
      <div className="border-t border-[#EBEBEB] p-3 shrink-0">
        <button
          type="button"
          onClick={() => {
            navigate("/super-admin/profile");
            onCloseMobile?.();
          }}
          className="w-full flex items-center gap-2.5 rounded-xl px-2 py-2 hover:bg-[#F5F7FA] transition-colors text-left cursor-pointer"
        >
          <Avatar name={user?.name || "Super Admin"} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[#171717] truncate">
              {user?.name || "Super Admin"}
            </p>
            <p className="text-[11px] text-[#737373] truncate">Root Governance</p>
          </div>
        </button>
      </div>
    </div>
  );
}

export function SuperAdminLayout() {
  const { user, updateUser } = useAuth();
  const { themePreference, setTheme } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let active = true;
    const loadUnread = async () => {
      try {
        const res = await superAdminService.listNotifications(1);
        if (active && typeof res?.unread_count === "number") {
          setUnreadCount(res.unread_count);
        }
      } catch {
        // Silent background check
      }
    };
    loadUnread();
    const onRefresh = () => loadUnread();
    window.addEventListener("tv:sa-notifications-updated", onRefresh);
    return () => {
      active = false;
      window.removeEventListener("tv:sa-notifications-updated", onRefresh);
    };
  }, []);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await superAdminService.logout();
      updateUser(null);
      toast.success("Super Admin session ended.");
      navigate("/login", { replace: true });
    } catch {
      updateUser(null);
      navigate("/login", { replace: true });
    } finally {
      setLoggingOut(false);
      setLogoutConfirmOpen(false);
    }
  };

  return (
    <div className="min-h-screen flex bg-[#F5F7FA]">
      <aside className="hidden lg:block shrink-0">
        <div className="sticky top-0 h-screen">
          <SuperAdminSidebar unreadCount={unreadCount} />
        </div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/35"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-50 h-full">
            <SuperAdminSidebar onCloseMobile={() => setMobileOpen(false)} unreadCount={unreadCount} />
          </div>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        {/* Global Super Admin Header */}
        <header className="tv-header sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-[#EBEBEB] bg-white/95 backdrop-blur-xs px-4 py-3 sm:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3]"
              aria-label="Open Super Admin navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EAF2FF] border border-[#B6D4EF] px-2.5 py-0.5 text-[11px] font-semibold text-[#2563EB]">
                <ShieldCheck className="w-3.5 h-3.5" />
                Root Governance Console
              </span>
              <span className="hidden md:inline text-xs text-[#737373] truncate">
                Metadata &amp; Security Oversight · Private Files Locked
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Theme toggle */}
            <div className="hidden sm:flex items-center rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-0.5">
              {[
                { key: "light", icon: Sun, label: "Light theme" },
                { key: "dark", icon: Moon, label: "Dark theme" },
                { key: "system", icon: Monitor, label: "System theme" },
              ].map((t) => {
                const Icon = t.icon;
                const active = themePreference === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTheme(t.key)}
                    aria-label={t.label}
                    title={t.label}
                    className={`rounded-md p-1.5 transition-colors cursor-pointer ${
                      active
                        ? "bg-white text-[#2563EB] shadow-2xs"
                        : "text-[#737373] hover:text-[#171717]"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => navigate("/super-admin/notifications")}
              className="relative rounded-lg border border-[#E5E7EB] bg-white p-2 text-[#525252] hover:bg-[#F5F7FA] hover:text-[#171717] transition-colors cursor-pointer"
              aria-label="Super Admin notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#2563EB] px-1 text-[10px] font-semibold text-white">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigate("/super-admin/profile")}
              className="hidden sm:flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 hover:bg-[#F5F7FA] transition-colors cursor-pointer"
            >
              <Avatar name={user?.name || "Super Admin"} size="xs" />
              <span className="text-xs font-medium text-[#171717] max-w-[120px] truncate">
                {user?.name || "Super Admin"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setLogoutConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-[#FFF2F0] px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100/80 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-8 sm:py-7 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>

      <ConfirmDialog
        open={logoutConfirmOpen}
        title="End Super Admin Session?"
        description="You will be signed out of the root governance console and returned to the TrustVault login screen."
        confirmLabel="Sign Out"
        danger
        loading={loggingOut}
        onCancel={() => setLogoutConfirmOpen(false)}
        onConfirm={handleLogout}
      />
    </div>
  );
}
