import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Bell, Menu, ShieldCheck } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { PROFILE_UPDATED_EVENT, profileService } from "../../services/profileService";
import { Avatar } from "../common/Avatar";
import { ConfirmDialog } from "../common/ConfirmDialog";
import { NotificationDropdown } from "./NotificationDropdown";
import { ProfileDropdown } from "./ProfileDropdown";
import { ProfileInformationModal } from "../profile/ProfileInformationModal";
import { EditProfileModal } from "../profile/EditProfileModal";
import { StorageIndicator } from "./StorageIndicator";

export function GlobalHeader({ onOpenMobile }) {
  const { user, unreadNotifications, storageQuota, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const containerRef = useRef(null);

  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [photoUrl, setPhotoUrl] = useState("");

  useEffect(() => {
    const prefs = profileService.getLocalPreferences(user?.id);
    setPhotoUrl(prefs.photoDataUrl || "");
  }, [user?.id]);

  useEffect(() => {
    const onProfileUpdated = () => {
      const prefs = profileService.getLocalPreferences(user?.id);
      setPhotoUrl(prefs.photoDataUrl || "");
    };
    window.addEventListener(PROFILE_UPDATED_EVENT, onProfileUpdated);
    return () => window.removeEventListener(PROFILE_UPDATED_EVENT, onProfileUpdated);
  }, [user?.id]);

  // Close dropdowns on route changes
  useEffect(() => {
    setNotifOpen(false);
    setProfileOpen(false);
  }, [location.pathname]);

  // Close dropdowns on outside click or Escape key
  useEffect(() => {
    if (!notifOpen && !profileOpen) return undefined;
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === "Escape") {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [notifOpen, profileOpen]);

  const displayName = user?.full_name || user?.name || user?.email || "User";

  const handleConfirmLogout = async () => {
    setSigningOut(true);
    try {
      await logout();
      setLogoutConfirmOpen(false);
      toast.info("Signed out.");
      navigate("/login", { replace: true });
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <>
      <header className="tv-global-header sticky top-0 z-30 min-h-[72px] shrink-0 flex items-center justify-between border-b border-[#EBEBEB] bg-white px-4 py-2 sm:px-6 lg:px-8">
        {/* Left: Mobile drawer button + TrustVault branding */}
        <div className="flex items-center gap-2.5 min-w-0">
          {onOpenMobile && (
            <button
              type="button"
              onClick={onOpenMobile}
              className="lg:hidden rounded-lg p-1.5 text-[#525252] hover:bg-[#F3F3F3] hover:text-[#171717] cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}
          <Link to="/dashboard" className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#171717] text-white shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <span className="text-sm font-semibold text-[#171717] tracking-tight">
              TrustVault
            </span>
          </Link>
        </div>

        {/* Right: Persistent Notification Bell + Profile Avatar with 1 GB Storage Indicator directly below avatar */}
        <div ref={containerRef} className="relative flex flex-col items-end gap-1.5">
          <div className="flex items-center gap-2.5">
            {/* Notification Bell + Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  setNotifOpen((prev) => !prev);
                }}
                aria-label="Notifications"
                aria-expanded={notifOpen}
                aria-haspopup="true"
                className="relative flex h-9 w-9 items-center justify-center rounded-full border border-[#EBEBEB] bg-white text-[#525252] hover:bg-[#F5F5F5] hover:text-[#171717] transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#2563EB] px-1 text-[9px] font-semibold leading-none text-white">
                    {unreadNotifications > 99 ? "99+" : unreadNotifications}
                  </span>
                )}
              </button>

              <NotificationDropdown open={notifOpen} onClose={() => setNotifOpen(false)} />
            </div>

            {/* Profile Avatar + Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen(false);
                  setProfileOpen((prev) => !prev);
                }}
                aria-label="Open profile menu"
                aria-expanded={profileOpen}
                aria-haspopup="menu"
                className="rounded-full p-0.5 transition-all hover:ring-2 hover:ring-[#2563EB]/30 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 cursor-pointer"
              >
                <Avatar name={displayName} src={photoUrl} size="sm" />
              </button>

              <ProfileDropdown
                open={profileOpen}
                user={user}
                photoUrl={photoUrl}
                unreadNotifications={unreadNotifications}
                onOpenProfileModal={() => {
                  setProfileOpen(false);
                  setProfileModalOpen(true);
                }}
                onNavigateNotifications={() => {
                  setProfileOpen(false);
                  navigate("/notifications");
                }}
                onNavigateSettings={() => {
                  setProfileOpen(false);
                  navigate("/settings");
                }}
                onRequestSignOut={() => {
                  setProfileOpen(false);
                  setLogoutConfirmOpen(true);
                }}
              />
            </div>
          </div>

          {/* Mandatory 1 GB Remaining Storage Indicator directly below Top-Right Avatar */}
          <StorageIndicator storage={storageQuota} />
        </div>
      </header>

      <ProfileInformationModal
        open={profileModalOpen}
        user={user}
        photoUrl={photoUrl}
        onClose={() => setProfileModalOpen(false)}
        onEditProfile={() => {
          setProfileModalOpen(false);
          setEditModalOpen(true);
        }}
      />

      <EditProfileModal
        open={editModalOpen}
        onClose={() => setEditModalOpen(false)}
      />

      <ConfirmDialog
        open={logoutConfirmOpen}
        title="Sign Out"
        message="Are you sure you want to sign out?"
        confirmLabel="Sign Out"
        cancelLabel="Cancel"
        confirmVariant="danger"
        loading={signingOut}
        onConfirm={handleConfirmLogout}
        onCancel={() => !signingOut && setLogoutConfirmOpen(false)}
      />
    </>
  );
}
