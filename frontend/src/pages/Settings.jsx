import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bell,
  Calendar,
  KeyRound,
  Lock,
  LogOut,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  User,
  X,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { SecurityQuestionsPanel } from "../components/security/SecurityQuestionsPanel";
import { PasswordManagementSection } from "../components/security/PasswordManagementSection";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { useToast } from "../context/ToastContext";
import { authService } from "../services/authService";
import { PROFILE_UPDATED_EVENT, profileService } from "../services/profileService";
import { profileSchema } from "../schemas/validationSchemas";
import { Avatar } from "../components/common/Avatar";
import { Button } from "../components/common/Button";
import { FormInput, FormSelect } from "../components/common/FormControls";
import { StatusBadge } from "../components/common/Badges";
import { Modal } from "../components/common/Modal";
import { extractErrorMessage, formatDateTime } from "../utils/format";

const STATES_BY_COUNTRY = {
  "United States": ["California", "New York", "Texas", "Washington", "Massachusetts"],
  India: ["Telangana", "Karnataka", "Maharashtra", "Delhi", "Tamil Nadu", "Andhra Pradesh"],
  "United Kingdom": ["London", "Manchester", "Edinburgh", "Bristol"],
  Canada: ["Ontario", "British Columbia", "Quebec", "Alberta"],
  Germany: ["Berlin", "Bavaria", "Hesse", "Hamburg"],
};

const SETTINGS_TABS = [
  { id: "basic", label: "Basic", icon: User },
  { id: "account", label: "Account", icon: Shield },
  { id: "security", label: "Security", icon: Lock },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "preferences", label: "Preferences", icon: SlidersHorizontal },
];

const SETTINGS_SEARCH_INDEX = [
  {
    id: "basic-photo",
    tab: "basic",
    category: "Basic",
    title: "Profile Picture & Update Photo",
    keywords: "avatar photo image upload profile picture",
    targetId: "settings-basic-section",
  },
  {
    id: "basic-name",
    tab: "basic",
    category: "Basic",
    title: "Display Name",
    keywords: "username full name display name profile",
    targetId: "settings-display-name",
  },
  {
    id: "basic-email",
    tab: "basic",
    category: "Basic",
    title: "Email Address",
    keywords: "email contact account registered email",
    targetId: "settings-email",
  },
  {
    id: "basic-personal",
    tab: "basic",
    category: "Basic",
    title: "Personal Information (Country, State, Phone)",
    keywords: "country state region phone personal information residence",
    targetId: "settings-country",
  },
  {
    id: "account-overview",
    tab: "account",
    category: "Account",
    title: "Account Type, Status & Registration Date",
    keywords: "role account type status registration member since id",
    targetId: "settings-account-section",
  },
  {
    id: "account-delete",
    tab: "account",
    category: "Account",
    title: "Delete Account",
    keywords: "deactivate remove account management delete permanent",
    targetId: "settings-delete-account-btn",
  },
  {
    id: "security-password",
    tab: "security",
    category: "Security",
    title: "Change Password & Forgot Password",
    keywords: "current password new password confirm password change update reset",
    targetId: "settings-security-section",
  },
  {
    id: "security-questions",
    tab: "security",
    category: "Security",
    title: "Two-Factor Verification & Security Questions",
    keywords: "two factor 2fa predefined custom security questions recovery",
    targetId: "settings-security-section",
  },
  {
    id: "security-sessions",
    tab: "security",
    category: "Security",
    title: "Active Sessions & Login Activity",
    keywords: "sessions sign out logout login activity cookie",
    targetId: "settings-sessions-section",
  },
  {
    id: "notif-alerts",
    tab: "notifications",
    category: "Notifications",
    title: "Email, Sharing, Access & Security Alerts",
    keywords: "email sharing access request revocation security alerts activity notifications",
    targetId: "settings-notifications-section",
  },
  {
    id: "pref-theme",
    tab: "preferences",
    category: "Preferences",
    title: "Theme Selection (Light / Dark / System)",
    keywords: "appearance theme light dark system",
    targetId: "pref-theme",
  },
  {
    id: "pref-regional",
    tab: "preferences",
    category: "Preferences",
    title: "Language & Time Zone",
    keywords: "language timezone region locale",
    targetId: "pref-language",
  },
  {
    id: "pref-documents-privacy",
    tab: "preferences",
    category: "Preferences",
    title: "Default Document Viewing & Privacy Preferences",
    keywords: "document viewing interaction share permission privacy visibility compact motion",
    targetId: "pref-doc-view",
  },
];

function formatMemberDate(rawDate) {
  if (!rawDate) return "";
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return formatDateTime(rawDate);
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function ToggleSwitch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
        checked ? "bg-[#2563EB]" : "bg-[#D1D5DB]"
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-2xs transition-transform ${
          checked ? "translate-x-4.5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

export function Settings() {
  const { user, logout, updateUser } = useAuth();
  const { theme, isDark, setTheme } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [activeTab, setActiveTab] = useState("basic");
  const [searchQuery, setSearchQuery] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [sqConfigured, setSqConfigured] = useState(null);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteChallenge, setDeleteChallenge] = useState(null);
  const [deleteBlockError, setDeleteBlockError] = useState("");
  const [loadingDeleteChallenge, setLoadingDeleteChallenge] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deletePredefinedAnswer, setDeletePredefinedAnswer] = useState("");
  const [deleteCustomAnswer, setDeleteCustomAnswer] = useState("");
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);

  const [notifPrefs, setNotifPrefs] = useState({
    emailAlerts: true,
    sharingUpdates: true,
    accessEvents: true,
    revocationAlerts: true,
    securityAlerts: true,
    accountActivity: true,
  });
  const [uiPrefs, setUiPrefs] = useState({
    theme: "Light",
    language: "English",
    timezone: "UTC",
    defaultViewerMode: "inline",
    defaultSharePermission: "VIEW",
    privacyHidePreviews: false,
    privacyMaskEmailInPreviews: false,
    compactTables: false,
    reduceMotion: false,
  });

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      displayName: user?.name || "",
      email: user?.email || "",
      country: "United States",
      state: "California",
      phone: "",
    },
  });

  const selectedCountry = watch("country");

  useEffect(() => {
    const syncProfilePrefs = () => {
      const saved = profileService.getLocalPreferences(user?.id);
      setPhotoUrl(saved.photoDataUrl || "");
      if (user) {
        reset({
          displayName: user.full_name || user.name || "",
          email: user.email || "",
          country: user.country || saved.country || "United States",
          state: user.state || saved.state || "California",
          phone: user.phone ?? saved.phone ?? "",
        });
      }
    };
    window.addEventListener(PROFILE_UPDATED_EVENT, syncProfilePrefs);
    return () => window.removeEventListener(PROFILE_UPDATED_EVENT, syncProfilePrefs);
  }, [user, reset]);

  useEffect(() => {
    let active = true;
    profileService
      .getProfile()
      .then(({ preferences }) => {
        if (!active) return;
        setPhotoUrl(preferences.photoDataUrl || "");
        setNotifPrefs(preferences.notifications);
        setUiPrefs(preferences.interfacePrefs);
        reset({
          displayName: preferences.displayName,
          email: preferences.email,
          country: preferences.country,
          state: preferences.state,
          phone: preferences.phone,
        });
      })
      .catch(() => {
        // Keep defaults from AuthContext if profile refresh fails transiently
      });

    authService
      .getSecurityQuestionsStatus()
      .then((sq) => {
        if (active && sq && typeof sq.configured === "boolean") {
          setSqConfigured(sq.configured);
        }
      })
      .catch(() => {
        // Keep null if status cannot be verified
      });

    return () => {
      active = false;
    };
  }, [reset]);

  const handlePhotoPick = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 1024 * 1024) {
      toast.error("Please choose an image smaller than 1 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      setPhotoUrl(dataUrl);
      profileService.saveLocalPreferences(user?.id, { photoDataUrl: dataUrl });
      toast.success("Profile photo updated.");
    };
    reader.readAsDataURL(file);
  };

  const onSaveBasic = async (values) => {
    try {
      const updatedUser = await profileService.updateProfile(user?.id, values);
      if (updatedUser) {
        updateUser(updatedUser);
      }
      toast.success("Profile information updated.");
    } catch (err) {
      toast.error(extractErrorMessage(err, "Unable to update profile information."));
    }
  };

  const saveNotifPrefs = (next) => {
    setNotifPrefs(next);
    profileService.saveLocalPreferences(user?.id, { notifications: next });
    toast.success("Notification preferences updated.");
  };

  const saveUiPrefs = (next) => {
    setUiPrefs(next);
    profileService.saveLocalPreferences(user?.id, { interfacePrefs: next });
    toast.success("Preferences updated.");
  };

  const handleSignOut = async () => {
    await logout();
    toast.info("Signed out.");
    navigate("/login");
  };

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return SETTINGS_SEARCH_INDEX.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const handleSelectSearchResult = (item) => {
    setActiveTab(item.tab);
    setSearchQuery("");
    setTimeout(() => {
      const el = document.getElementById(item.targetId);
      if (el) {
        el.scrollIntoView({ behavior: uiPrefs.reduceMotion ? "auto" : "smooth", block: "center" });
        if (typeof el.focus === "function" && (el.tagName === "INPUT" || el.tagName === "SELECT")) {
          el.focus();
        }
      }
    }, 180);
  };

  const stateOptions = STATES_BY_COUNTRY[selectedCountry] || ["Other"];
  const currentDisplayName =
    watch("displayName") || user?.full_name || user?.name || user?.email || "User";
  const currentEmail = watch("email") || user?.email || "";
  const currentCountry = watch("country") || "";
  const currentState = watch("state") || "";
  const memberDateLabel = formatMemberDate(user?.created_at);

  const cardClass = isDark
    ? "rounded-2xl border border-[#292E3A] bg-[#151821] text-[#F5F7FA] p-6 sm:p-8 shadow-2xs"
    : "rounded-2xl border border-[#EBEBEB] bg-white text-[#171717] p-6 sm:p-8 shadow-2xs";
  const subRowClass = isDark
    ? "flex items-center justify-between gap-4 rounded-xl border border-[#292E3A] bg-[#1B1F2A] p-4 hover:bg-[#232836]"
    : "flex items-center justify-between gap-4 rounded-xl border border-[#EBEBEB] bg-[#FAFAFA]/60 p-4 hover:bg-[#FAFAFA]";
  const mutedTextClass = isDark ? "text-[#A1A9B8]" : "text-[#6B7280]";
  const headingTextClass = isDark ? "text-[#F5F7FA]" : "text-[#171717]";

  return (
    <div
      className={`min-h-[calc(100vh-56px)] w-full flex flex-col transition-colors ${
        isDark ? "bg-[#090A0F] text-[#F5F7FA]" : "bg-[#F5F5F5] text-[#171717]"
      }`}
    >
      {/* Full-Width Central Settings Workspace (GlobalHeader persists in AppLayout) */}
      <div className="w-full flex-1 px-4 py-6 sm:px-8 lg:px-10 space-y-5">
        {/* 2. Full-Width Search Settings Bar */}
        <section aria-label="Search settings" className="relative w-full">
          <div className="relative w-full">
            <Search
              className={`pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 ${mutedTextClass}`}
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search settings..."
              aria-label="Search settings"
              className={`w-full rounded-xl border py-2.5 pl-10 pr-10 text-sm transition-colors focus:outline-none focus:border-[#2563EB] ${
                isDark
                  ? "border-[#262B36] bg-[#141821] text-white placeholder:text-[#6B7280]"
                  : "border-[#E5E7EB] bg-white text-[#171717] placeholder:text-[#9CA3AF]"
              }`}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className={`absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 transition-colors cursor-pointer ${
                  isDark ? "text-[#9CA3AF] hover:text-white" : "text-[#6B7280] hover:text-[#171717]"
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {searchQuery.trim().length > 0 && (
            <div
              role="region"
              aria-label="Settings search results"
              className={`mt-2 w-full rounded-xl border shadow-sm overflow-hidden ${
                isDark ? "border-[#262B36] bg-[#141821]" : "border-[#EBEBEB] bg-white"
              }`}
            >
              {searchResults.length > 0 ? (
                <ul className={`divide-y ${isDark ? "divide-[#262B36]" : "divide-[#F0F0F0]"}`}>
                  {searchResults.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleSelectSearchResult(item)}
                        className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                          isDark ? "hover:bg-[#1C222E]" : "hover:bg-[#FAFAFA]"
                        }`}
                      >
                        <span className={`text-xs font-medium ${headingTextClass}`}>
                          {item.title}
                        </span>
                        <span className="rounded-full bg-[#2563EB]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#2563EB] shrink-0">
                          {item.category}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={`px-4 py-3 text-xs ${mutedTextClass}`}>
                  No settings matched &ldquo;{searchQuery.trim()}&rdquo;. Try searching for password, notifications, theme, or account.
                </p>
              )}
            </div>
          )}
        </section>

        {/* 3. Compact Profile Information Card */}
        <section
          aria-label="Profile overview"
          className={`tv-profile-banner-card w-full rounded-t-2xl rounded-b-xl border px-6 py-6 text-center shadow-2xs transition-colors ${
            isDark
              ? "border-[#292E3A] bg-[#151821] text-[#F5F7FA]"
              : "border-[#EBEBEB] bg-white text-[#171717]"
          }`}
        >
          <div className="flex justify-center">
            <Avatar
              name={currentDisplayName}
              src={photoUrl}
              className={`!h-14 !w-14 !text-base ${
                isDark
                  ? "border-[#374151] bg-[#1F2937] text-white"
                  : "border-[#E5E7EB] bg-[#F3F4F6] text-[#171717]"
              }`}
            />
          </div>
          <h1 className={`mt-3 text-base font-semibold tracking-tight break-words ${headingTextClass}`}>
            {currentDisplayName}
          </h1>
          <p className={`mt-0.5 text-xs ${mutedTextClass}`}>{currentEmail}</p>

          {typeof user?.is_active === "boolean" && (
            <div className="mt-2.5 flex justify-center">
              <span
                className={`inline-flex items-center rounded-full border px-3 py-0.5 text-[11px] font-medium ${
                  user.is_active
                    ? isDark
                      ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-400"
                      : "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : isDark
                      ? "border-rose-500/30 bg-rose-500/15 text-rose-400"
                      : "border-rose-200 bg-rose-50 text-rose-700"
                }`}
              >
                {user.is_active ? "Active Account" : "Inactive Account"}
              </span>
            </div>
          )}

          <p className={`mt-2.5 inline-flex items-center justify-center gap-1.5 text-xs ${mutedTextClass}`}>
            <Calendar className="w-3.5 h-3.5 opacity-75" aria-hidden="true" />
            <span>
              {memberDateLabel
                ? `Member since ${memberDateLabel}`
                : `TrustVault ${user?.role || "USER"} account`}
            </span>
          </p>
        </section>

        {/* 4. Five Equally Distributed Settings Navigation Tabs (Full Width ~20% each on md+) */}
        <nav
          className={`w-full rounded-xl border p-1.5 flex md:grid md:grid-cols-5 gap-1.5 overflow-x-auto ${
            isDark ? "border-[#262B36] bg-[#141821]" : "border-[#EBEBEB] bg-white"
          }`}
          role="tablist"
          aria-label="Settings sections"
        >
          {SETTINGS_TABS.map((tab) => {
            const isActive = tab.id === activeTab;
            const TabIcon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0 md:shrink ${
                  isActive
                    ? "bg-[#2563EB] text-white shadow-2xs"
                    : isDark
                    ? "text-[#D1D5DB] hover:bg-[#1E2430] hover:text-white"
                    : "text-[#374151] hover:bg-[#F5F5F5] hover:text-[#171717]"
                }`}
              >
                <TabIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* 5. Full-Width Selected Settings Content */}
        <div className="w-full">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={uiPrefs.reduceMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={uiPrefs.reduceMotion ? { opacity: 1 } : { opacity: 0, y: -4 }}
              transition={{ duration: uiPrefs.reduceMotion ? 0 : 0.16, ease: "easeOut" }}
              className="w-full"
            >
              {/* BASIC SETTINGS */}
              {activeTab === "basic" && (
                <div id="settings-basic-section" className={`${cardClass} space-y-6`}>
                  <div>
                    <h2 className={`text-base font-semibold ${headingTextClass}`}>Basic Settings</h2>
                    <p className={`text-xs mt-0.5 ${mutedTextClass}`}>
                      Manage your profile picture, display name, email address, and personal information.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <span className={`block text-[13px] font-medium ${headingTextClass}`}>
                      Profile picture
                    </span>
                    <div className="flex items-center gap-3.5">
                      <Avatar name={currentDisplayName} src={photoUrl} size="lg" />
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoPick}
                        className="hidden"
                      />
                      <Button variant="soft" size="sm" onClick={() => fileInputRef.current?.click()}>
                        Update Photo
                      </Button>
                    </div>
                  </div>

                  <form onSubmit={handleSubmit(onSaveBasic)} className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <FormInput
                        id="settings-display-name"
                        label="Display name"
                        error={errors.displayName?.message}
                        {...register("displayName")}
                      />

                      <FormInput
                        id="settings-email"
                        label="Email address"
                        type="email"
                        readOnly
                        className="bg-[#FAFAFA] text-[#525252] cursor-not-allowed"
                        error={errors.email?.message}
                        {...register("email")}
                      />

                      <FormSelect
                        id="settings-country"
                        label="Country of Residence"
                        error={errors.country?.message}
                        {...register("country", {
                          onChange: (e) => {
                            const nextList = STATES_BY_COUNTRY[e.target.value] || ["Other"];
                            setValue("state", nextList[0]);
                          },
                        })}
                      >
                        {Object.keys(STATES_BY_COUNTRY).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </FormSelect>

                      <FormSelect
                        id="settings-state"
                        label="State / Region"
                        error={errors.state?.message}
                        {...register("state")}
                      >
                        {stateOptions.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </FormSelect>
                    </div>

                    <FormInput
                      id="settings-phone"
                      label="Personal Phone Number"
                      placeholder="+1 (555) 010-2030"
                      error={errors.phone?.message}
                      {...register("phone")}
                    />

                    <div className="pt-2">
                      <Button type="submit" disabled={isSubmitting} className="w-full py-2.5 justify-center">
                        {isSubmitting ? "Updating..." : "Update Profile"}
                      </Button>
                    </div>
                  </form>
                </div>
              )}

              {/* ACCOUNT SETTINGS */}
              {activeTab === "account" && (
                <div id="settings-account-section" className={`${cardClass} space-y-6`}>
                  <div>
                    <h2 className={`text-base font-semibold ${headingTextClass}`}>Account Settings</h2>
                    <p className={`text-xs mt-0.5 ${mutedTextClass}`}>
                      Review your account classification, registration metadata, and account lifecycle controls.
                    </p>
                  </div>

                  <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 text-sm">
                    <div>
                      <dt className={`text-xs ${mutedTextClass}`}>Account Type</dt>
                      <dd className={`mt-1 font-semibold ${headingTextClass}`}>
                        {user?.role || "USER"}
                      </dd>
                    </div>
                    <div>
                      <dt className={`text-xs ${mutedTextClass}`}>Account Status</dt>
                      <dd className="mt-1">
                        <StatusBadge status={user?.is_active} />
                      </dd>
                    </div>
                    <div>
                      <dt className={`text-xs ${mutedTextClass}`}>Registration Date</dt>
                      <dd className={`mt-1 ${headingTextClass}`}>
                        {formatDateTime(user?.created_at)}
                      </dd>
                    </div>
                    <div>
                      <dt className={`text-xs ${mutedTextClass}`}>Country</dt>
                      <dd className={`mt-1 ${headingTextClass}`}>
                        {currentCountry || "Not provided"}
                      </dd>
                    </div>
                    <div>
                      <dt className={`text-xs ${mutedTextClass}`}>Region / State</dt>
                      <dd className={`mt-1 ${headingTextClass}`}>
                        {currentState || "Not provided"}
                      </dd>
                    </div>
                    <div>
                      <dt className={`text-xs ${mutedTextClass}`}>Account ID</dt>
                      <dd className={`mt-1 font-mono text-xs break-all ${headingTextClass}`}>
                        {user?.id}
                      </dd>
                    </div>
                  </dl>

                  <div
                    className={`border-t pt-5 space-y-4 ${
                      isDark ? "border-[#262B36]" : "border-[#EBEBEB]"
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <h3 className={`text-sm font-semibold ${headingTextClass}`}>
                          Account Management — Sign Out
                        </h3>
                        <p className={`text-xs leading-relaxed ${mutedTextClass}`}>
                          End your current authenticated server session immediately.
                        </p>
                      </div>
                      <Button type="button" variant="outline" onClick={handleSignOut}>
                        <LogOut className="w-4 h-4" />
                        Sign out
                      </Button>
                    </div>

                    <div
                      className={`border-t pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                        isDark ? "border-[#262B36]" : "border-[#EBEBEB]"
                      }`}
                    >
                      <div className="space-y-1">
                        <h3 className={`text-sm font-semibold ${headingTextClass}`}>Delete Account</h3>
                        <p className={`text-xs leading-relaxed ${mutedTextClass}`}>
                          Permanently deactivates your account, removes all owned documents from GridFS, revokes active shares, and preserves tamper-evident audit trails.
                        </p>
                      </div>
                      <Button
                        id="settings-delete-account-btn"
                        type="button"
                        variant="dangerSoft"
                        disabled={loadingDeleteChallenge}
                        onClick={async () => {
                          setDeletePassword("");
                          setDeletePredefinedAnswer("");
                          setDeleteCustomAnswer("");
                          setDeleteConfirmed(false);
                          setDeleteBlockError("");
                          setDeleteChallenge(null);
                          setLoadingDeleteChallenge(true);
                          try {
                            const data = await profileService.initiateDeleteChallenge();
                            setDeleteChallenge(data);
                            setDeleteModalOpen(true);
                          } catch (err) {
                            const msg = extractErrorMessage(
                              err,
                              "Account deletion verification is currently unavailable."
                            );
                            setDeleteBlockError(msg);
                            toast.error(msg);
                          } finally {
                            setLoadingDeleteChallenge(false);
                          }
                        }}
                      >
                        {loadingDeleteChallenge ? "Preparing..." : "Delete Account"}
                      </Button>
                    </div>
                    {deleteBlockError && (
                      <div className="mt-3 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]">
                        {deleteBlockError}
                      </div>
                    )}
                  </div>

                  <Modal
                    open={deleteModalOpen}
                    title="Confirm Account Deletion"
                    onClose={async () => {
                      if (deletingAccount) return;
                      try {
                        await profileService.cancelDeleteChallenge();
                      } catch {
                        // ignore cancellation network errors on close
                      }
                      setDeletePassword("");
                      setDeletePredefinedAnswer("");
                      setDeleteCustomAnswer("");
                      setDeleteConfirmed(false);
                      setDeleteChallenge(null);
                      setDeleteModalOpen(false);
                    }}
                  >
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!deleteConfirmed) {
                          toast.error("Please confirm permanent account deletion.");
                          return;
                        }
                        const method = deleteChallenge?.verification_method;
                        if (method === "security_questions") {
                          if (!deletePredefinedAnswer.trim() || !deleteCustomAnswer.trim()) {
                            toast.error("Please answer both security questions to confirm.");
                            return;
                          }
                        } else if (!deletePassword) {
                          toast.error("Please enter your current password to confirm.");
                          return;
                        }
                        setDeletingAccount(true);
                        try {
                          const payload =
                            method === "security_questions"
                              ? {
                                  challenge_id: deleteChallenge?.challenge_id,
                                  predefined_answer: deletePredefinedAnswer,
                                  custom_answer: deleteCustomAnswer,
                                  confirm_deletion: true,
                                }
                              : {
                                  challenge_id: deleteChallenge?.challenge_id,
                                  password: deletePassword,
                                  confirm_deletion: true,
                                };
                          await profileService.deleteAccount(payload);
                          updateUser(null);
                          toast.success("Account deleted and session invalidated.");
                          navigate("/login", { replace: true });
                        } catch (err) {
                          const msg = extractErrorMessage(err, "Failed to delete account.");
                          toast.error(msg);
                          if (err?.response?.status === 403 || err?.response?.status === 409) {
                            try {
                              const refreshed = await profileService.initiateDeleteChallenge();
                              setDeleteChallenge(refreshed);
                            } catch {
                              setDeleteModalOpen(false);
                            }
                          }
                        } finally {
                          setDeletingAccount(false);
                        }
                      }}
                      className="space-y-4"
                    >
                      <p className="text-xs text-[#525252] leading-relaxed">
                        This action is permanent. All owned files will be removed from private storage, active shares will be revoked immediately, and you will no longer be able to sign in.
                      </p>
                      {deleteChallenge?.verification_method === "security_questions" ? (
                        <div className="space-y-3">
                          <FormInput
                            id="delete-account-predefined-answer"
                            label={
                              deleteChallenge?.questions?.predefined_question ||
                              "Predefined security question"
                            }
                            type="password"
                            autoComplete="off"
                            value={deletePredefinedAnswer}
                            onChange={(e) => setDeletePredefinedAnswer(e.target.value)}
                            placeholder="Enter your answer"
                          />
                          <FormInput
                            id="delete-account-custom-answer"
                            label={
                              deleteChallenge?.questions?.custom_question ||
                              "Custom security question"
                            }
                            type="password"
                            autoComplete="off"
                            value={deleteCustomAnswer}
                            onChange={(e) => setDeleteCustomAnswer(e.target.value)}
                            placeholder="Enter your custom answer"
                          />
                        </div>
                      ) : (
                        <FormInput
                          id="delete-account-password"
                          label="Confirm current password"
                          type="password"
                          autoComplete="current-password"
                          value={deletePassword}
                          onChange={(e) => setDeletePassword(e.target.value)}
                          placeholder="Enter your password"
                        />
                      )}
                      <label className="flex items-start gap-2.5 text-xs text-[#525252] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={deleteConfirmed}
                          onChange={(e) => setDeleteConfirmed(e.target.checked)}
                          className="mt-0.5 rounded border-[#D4D4D4]"
                        />
                        <span>
                          I permanently confirm deletion of my TrustVault account and owned files.
                        </span>
                      </label>
                      <div className="flex justify-end gap-2.5 pt-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={async () => {
                            try {
                              await profileService.cancelDeleteChallenge();
                            } catch {
                              // ignore cancellation errors
                            }
                            setDeletePassword("");
                            setDeletePredefinedAnswer("");
                            setDeleteCustomAnswer("");
                            setDeleteConfirmed(false);
                            setDeleteChallenge(null);
                            setDeleteModalOpen(false);
                          }}
                          disabled={deletingAccount}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          variant="dangerSoft"
                          disabled={
                            deletingAccount ||
                            !deleteConfirmed ||
                            (deleteChallenge?.verification_method === "security_questions"
                              ? !deletePredefinedAnswer.trim() || !deleteCustomAnswer.trim()
                              : !deletePassword)
                          }
                        >
                          {deletingAccount ? "Deleting..." : "Delete Account"}
                        </Button>
                      </div>
                    </form>
                  </Modal>
                </div>
              )}

              {/* SECURITY SETTINGS */}
              {activeTab === "security" && (
                <div id="settings-security-section" className="space-y-5">
                  <PasswordManagementSection />

                  <SecurityQuestionsPanel />

                  <div id="settings-sessions-section" className={`${cardClass} space-y-5`}>
                    <div>
                      <h2 className={`text-base font-semibold ${headingTextClass}`}>
                        Two-Factor Authentication, Active Sessions &amp; Login Activity
                      </h2>
                      <p className={`text-xs mt-0.5 ${mutedTextClass}`}>
                        Verified server-side security posture for your account.
                      </p>
                    </div>

                    <div
                      className={`rounded-xl border p-4 flex items-start gap-3 ${
                        isDark
                          ? "border-[#1E3A5F] bg-[#0F1B2D] text-[#E5E7EB]"
                          : "border-[#B6D4EF]/60 bg-[#F0F6FB] text-[#171717]"
                      }`}
                    >
                      <ShieldCheck className="w-5 h-5 text-[#2563EB] shrink-0 mt-0.5" />
                      <div className="text-xs space-y-1">
                        <p className="font-semibold">Active Server-Side Session</p>
                        <p className={mutedTextClass}>
                          Protected with HttpOnly cookies, CSRF token synchronization, and per-request active-account verification. Updating or resetting your password immediately revokes other active sessions.
                        </p>
                      </div>
                    </div>

                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-1">
                      <div>
                        <dt className={mutedTextClass}>
                          Two-Factor Authentication (Security Questions)
                        </dt>
                        <dd className={`mt-1 font-medium flex items-center gap-1.5 ${headingTextClass}`}>
                          <KeyRound className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
                          <span>
                            {sqConfigured === true
                              ? "Configured (2 questions active)"
                              : sqConfigured === false
                              ? "Not configured yet"
                              : "Checking status..."}
                          </span>
                        </dd>
                      </div>
                      <div>
                        <dt className={mutedTextClass}>Recent Login Activity</dt>
                        <dd className={`mt-1 font-medium ${headingTextClass}`}>
                          {formatDateTime(user?.last_login_at)}
                        </dd>
                      </div>
                    </dl>

                    <div
                      className={`border-t pt-5 flex items-center justify-between gap-4 ${
                        isDark ? "border-[#262B36]" : "border-[#EBEBEB]"
                      }`}
                    >
                      <div>
                        <p className={`text-sm font-medium ${headingTextClass}`}>Session Management</p>
                        <p className={`text-xs ${mutedTextClass}`}>
                          Sign out and invalidate your server-side session immediately.
                        </p>
                      </div>
                      <Button variant="dangerSoft" onClick={handleSignOut}>
                        <LogOut className="w-4 h-4" />
                        Sign out
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {/* NOTIFICATIONS SETTINGS */}
              {activeTab === "notifications" && (
                <div id="settings-notifications-section" className={`${cardClass} space-y-5`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className={`text-base font-semibold ${headingTextClass}`}>
                        Notifications Settings
                      </h2>
                      <p className={`text-xs mt-0.5 ${mutedTextClass}`}>
                        Control how TrustVault notifies you about sharing, access, and security activity.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="soft"
                      size="sm"
                      onClick={() => navigate("/notifications")}
                    >
                      Open Notifications Inbox
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                    {[
                      {
                        key: "emailAlerts",
                        title: "Email notifications",
                        desc: "Receive critical security and account summaries via email.",
                      },
                      {
                        key: "sharingUpdates",
                        title: "Document-sharing notifications",
                        desc: "Notify when a colleague shares a document with you.",
                      },
                      {
                        key: "accessEvents",
                        title: "Document access notifications",
                        desc: "Notify when recipients view or download your shared files.",
                      },
                      {
                        key: "revocationAlerts",
                        title: "Access request & permission alerts",
                        desc: "Notify when access permissions are updated or revoked.",
                      },
                      {
                        key: "securityAlerts",
                        title: "Security alerts",
                        desc: "Alert on password changes, resets, and verification lockouts.",
                      },
                      {
                        key: "accountActivity",
                        title: "Account activity notifications",
                        desc: "Notify on new sign-ins and profile updates.",
                      },
                    ].map((item) => (
                      <div key={item.key} className={subRowClass}>
                        <div className="min-w-0 pr-3">
                          <p className={`text-sm font-medium ${headingTextClass}`}>{item.title}</p>
                          <p className={`text-xs mt-0.5 ${mutedTextClass}`}>{item.desc}</p>
                        </div>
                        <ToggleSwitch
                          checked={Boolean(notifPrefs[item.key])}
                          label={item.title}
                          onChange={(val) => saveNotifPrefs({ ...notifPrefs, [item.key]: val })}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* PREFERENCES SETTINGS */}
              {activeTab === "preferences" && (
                <div id="settings-preferences-section" className={`${cardClass} space-y-6`}>
                  <div>
                    <h2 className={`text-base font-semibold ${headingTextClass}`}>
                      Preferences Settings
                    </h2>
                    <p className={`text-xs mt-0.5 ${mutedTextClass}`}>
                      Customize appearance, regional defaults, document behavior, and privacy controls.
                    </p>
                  </div>

                  <div className="space-y-4">
                    <h3 className={`text-xs font-semibold uppercase tracking-wider ${mutedTextClass}`}>
                      Appearance &amp; Regional Preferences
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <FormSelect
                        id="pref-theme"
                        label="Theme"
                        value={theme}
                        onChange={async (e) => {
                          const nextTheme = await setTheme(e.target.value);
                          setUiPrefs((prev) => ({ ...prev, theme: nextTheme }));
                          toast.success(`Theme switched to ${nextTheme}.`);
                        }}
                      >
                        <option value="Light">Light</option>
                        <option value="Dark">Dark</option>
                        <option value="System">System</option>
                      </FormSelect>

                      <FormSelect
                        id="pref-language"
                        label="Language"
                        value={uiPrefs.language || "English"}
                        onChange={(e) => saveUiPrefs({ ...uiPrefs, language: e.target.value })}
                      >
                        <option value="English">English</option>
                        <option value="English (UK)">English (UK)</option>
                        <option value="Hindi">Hindi</option>
                        <option value="German">German</option>
                      </FormSelect>

                      <FormSelect
                        id="pref-timezone"
                        label="Time zone"
                        value={uiPrefs.timezone || "UTC"}
                        onChange={(e) => saveUiPrefs({ ...uiPrefs, timezone: e.target.value })}
                      >
                        <option value="UTC">UTC</option>
                        <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                        <option value="America/New_York">America/New_York (EST)</option>
                        <option value="America/Los_Angeles">America/Los_Angeles (PST)</option>
                        <option value="Europe/London">Europe/London (GMT)</option>
                      </FormSelect>
                    </div>
                  </div>

                  <div
                    className={`border-t pt-5 space-y-4 ${
                      isDark ? "border-[#262B36]" : "border-[#EBEBEB]"
                    }`}
                  >
                    <h3 className={`text-xs font-semibold uppercase tracking-wider ${mutedTextClass}`}>
                      Document Viewing &amp; Interaction Preferences
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <FormSelect
                        id="pref-doc-view"
                        label="Default document viewing"
                        value={uiPrefs.defaultViewerMode || "inline"}
                        onChange={(e) =>
                          saveUiPrefs({ ...uiPrefs, defaultViewerMode: e.target.value })
                        }
                      >
                        <option value="inline">Inline secure preview</option>
                        <option value="metadata">Details summary first</option>
                      </FormSelect>

                      <FormSelect
                        id="pref-share-perm"
                        label="Default share interaction"
                        value={uiPrefs.defaultSharePermission || "VIEW"}
                        onChange={(e) =>
                          saveUiPrefs({ ...uiPrefs, defaultSharePermission: e.target.value })
                        }
                      >
                        <option value="VIEW">View Only (Recommended)</option>
                        <option value="DOWNLOAD">View &amp; Download</option>
                      </FormSelect>
                    </div>
                  </div>

                  <div
                    className={`border-t pt-5 space-y-3.5 ${
                      isDark ? "border-[#262B36]" : "border-[#EBEBEB]"
                    }`}
                  >
                    <h3 className={`text-xs font-semibold uppercase tracking-wider ${mutedTextClass}`}>
                      Privacy &amp; Interface Controls
                    </h3>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                      {[
                        {
                          key: "privacyHidePreviews",
                          title: "Hide document snippets in alerts",
                          desc: "Avoid showing filenames inside workspace toast previews.",
                        },
                        {
                          key: "privacyMaskEmailInPreviews",
                          title: "Mask colleague emails in lists",
                          desc: "Display concise colleague identifiers when sharing.",
                        },
                        {
                          key: "compactTables",
                          title: "Compact table density",
                          desc: "Display tighter row spacing across document and audit tables.",
                        },
                        {
                          key: "reduceMotion",
                          title: "Reduce interface motion",
                          desc: "Minimize tab and panel transition animations.",
                        },
                      ].map((item) => (
                        <div key={item.key} className={subRowClass}>
                          <div className="min-w-0 pr-3">
                            <p className={`text-sm font-medium ${headingTextClass}`}>{item.title}</p>
                            <p className={`text-xs mt-0.5 ${mutedTextClass}`}>{item.desc}</p>
                          </div>
                          <ToggleSwitch
                            checked={Boolean(uiPrefs[item.key])}
                            label={item.title}
                            onChange={(val) => saveUiPrefs({ ...uiPrefs, [item.key]: val })}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
