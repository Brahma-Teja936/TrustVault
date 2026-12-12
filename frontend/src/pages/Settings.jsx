import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { LogOut, ShieldCheck } from "lucide-react";
import { SecurityQuestionsPanel } from "../components/security/SecurityQuestionsPanel";
import { PasswordManagementSection } from "../components/security/PasswordManagementSection";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { profileService } from "../services/profileService";
import { profileSchema } from "../schemas/validationSchemas";
import { Avatar } from "../components/common/Avatar";
import { Button } from "../components/common/Button";
import { FormInput, FormSelect } from "../components/common/FormControls";
import { StatusBadge } from "../components/common/Badges";
import { Modal } from "../components/common/Modal";
import { Tabs } from "../components/common/Tabs";
import { extractErrorMessage, formatDateTime } from "../utils/format";

const STATES_BY_COUNTRY = {
  "United States": ["California", "New York", "Texas", "Washington", "Massachusetts"],
  India: ["Telangana", "Karnataka", "Maharashtra", "Delhi", "Tamil Nadu", "Andhra Pradesh"],
  "United Kingdom": ["London", "Manchester", "Edinburgh", "Bristol"],
  Canada: ["Ontario", "British Columbia", "Quebec", "Alberta"],
  Germany: ["Berlin", "Bavaria", "Hesse", "Hamburg"],
};

const SETTINGS_TABS = [
  { id: "basic", label: "Basic" },
  { id: "account", label: "Account" },
  { id: "security", label: "Security" },
  { id: "notifications", label: "Notifications" },
  { id: "preferences", label: "Preferences" },
];

export function Settings() {
  const { user, logout, updateUser } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [activeTab, setActiveTab] = useState("basic");
  const [photoUrl, setPhotoUrl] = useState("");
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
  });
  const [uiPrefs, setUiPrefs] = useState({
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
      toast.success("Profile information saved.");
    } catch (err) {
      toast.error(extractErrorMessage(err, "Unable to save profile information."));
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
    toast.success("Interface preferences saved.");
  };

  const stateOptions = STATES_BY_COUNTRY[selectedCountry] || ["Other"];

  return (
    <div className="max-w-[600px] space-y-6">
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold text-[#171717] tracking-tight">Settings</h1>
        <Tabs tabs={SETTINGS_TABS} activeTab={activeTab} onChange={setActiveTab} />
      </div>

      {/* BASIC TAB — Exact visual match to Reference Screenshot 46 */}
      {activeTab === "basic" && (
        <div className="rounded-2xl border border-[#EBEBEB] bg-white p-7 shadow-2xs space-y-6">
          <h2 className="text-base font-semibold text-[#171717]">Profile information</h2>

          <div className="space-y-2">
            <span className="block text-[13px] font-medium text-[#171717]">Profile</span>
            <div className="flex items-center gap-3.5">
              <Avatar name={watch("displayName") || user?.name} src={photoUrl} size="lg" />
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
              label="State of Residence"
              error={errors.state?.message}
              {...register("state")}
            >
              {stateOptions.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </FormSelect>

            <FormInput
              id="settings-phone"
              label="Phone Number"
              placeholder="+1 (555) 010-2030"
              error={errors.phone?.message}
              {...register("phone")}
            />

            <div className="pt-2">
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? "Saving..." : "Save"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* ACCOUNT TAB */}
      {activeTab === "account" && (
        <div className="rounded-2xl border border-[#EBEBEB] bg-white p-7 shadow-2xs space-y-6">
          <h2 className="text-base font-semibold text-[#171717]">Account details</h2>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs text-[#737373]">Account ID</dt>
              <dd className="mt-1 font-mono text-xs text-[#171717] break-all">{user?.id}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#737373]">Assigned Role</dt>
              <dd className="mt-1 font-semibold text-[#171717]">{user?.role}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#737373]">Account Status</dt>
              <dd className="mt-1">
                <StatusBadge status={user?.is_active} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#737373]">Member Since</dt>
              <dd className="mt-1 text-[#171717]">{formatDateTime(user?.created_at)}</dd>
            </div>
          </dl>

          <div className="border-t border-[#EBEBEB] pt-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[#171717]">Delete Account</h3>
                <p className="text-xs text-[#6B7280] leading-relaxed">
                  Permanently deactivates your account, removes all owned documents from GridFS, revokes active shares, and preserves tamper-evident audit trails.
                </p>
              </div>
              <Button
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

      {/* SECURITY TAB */}
      {activeTab === "security" && (
        <div className="space-y-5">
          <PasswordManagementSection />

          <SecurityQuestionsPanel />

          <div className="rounded-2xl border border-[#EBEBEB] bg-white p-7 shadow-2xs space-y-5">
            <h2 className="text-base font-semibold text-[#171717]">Session Security</h2>

            <div className="rounded-xl bg-[#F0F6FB] border border-[#B6D4EF]/60 p-4 flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-sky-800 shrink-0 mt-0.5" />
              <div className="text-xs text-[#171717] space-y-1">
                <p className="font-semibold">Active Server-Side Session</p>
                <p className="text-[#525252]">
                  Protected with HttpOnly cookies, CSRF token synchronization, and per-request active-account verification. Last sign-in: {formatDateTime(user?.last_login_at)}.
                </p>
              </div>
            </div>

            <div className="border-t border-[#EBEBEB] pt-5 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#171717]">Current Session</p>
                <p className="text-xs text-[#6B7280]">Sign out and invalidate your server-side session immediately.</p>
              </div>
              <Button
                variant="dangerSoft"
                onClick={async () => {
                  await logout();
                  toast.info("Signed out.");
                  navigate("/login");
                }}
              >
                <LogOut className="w-4 h-4" />
                Sign out
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* NOTIFICATIONS TAB */}
      {activeTab === "notifications" && (
        <div className="rounded-2xl border border-[#EBEBEB] bg-white p-7 shadow-2xs space-y-5">
          <h2 className="text-base font-semibold text-[#171717]">Notification Preferences</h2>
          {[
            { key: "emailAlerts", title: "Email notification alerts", desc: "Receive alerts for critical security events." },
            { key: "sharingUpdates", title: "Sharing notifications", desc: "Notify when a document is shared with you." },
            { key: "accessEvents", title: "Access notifications", desc: "Notify when colleagues view or download your documents." },
            { key: "revocationAlerts", title: "Revocation notifications", desc: "Notify when share permissions are updated or revoked." },
          ].map((item) => (
            <label
              key={item.key}
              className="flex items-center justify-between gap-4 rounded-xl border border-[#F0F0F0] p-3.5 cursor-pointer hover:bg-[#FAFAFA]"
            >
              <div>
                <p className="text-sm font-medium text-[#171717]">{item.title}</p>
                <p className="text-xs text-[#6B7280]">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(notifPrefs[item.key])}
                onChange={(e) => saveNotifPrefs({ ...notifPrefs, [item.key]: e.target.checked })}
                className="h-4 w-4 accent-[#171717]"
              />
            </label>
          ))}
        </div>
      )}

      {/* PREFERENCES TAB */}
      {activeTab === "preferences" && (
        <div className="rounded-2xl border border-[#EBEBEB] bg-white p-7 shadow-2xs space-y-5">
          <h2 className="text-base font-semibold text-[#171717]">Interface Preferences</h2>
          {[
            { key: "compactTables", title: "Compact table density", desc: "Display tighter row spacing across document and audit tables." },
            { key: "reduceMotion", title: "Reduce interface motion", desc: "Minimize card and panel transitions." },
          ].map((item) => (
            <label
              key={item.key}
              className="flex items-center justify-between gap-4 rounded-xl border border-[#F0F0F0] p-3.5 cursor-pointer hover:bg-[#FAFAFA]"
            >
              <div>
                <p className="text-sm font-medium text-[#171717]">{item.title}</p>
                <p className="text-xs text-[#6B7280]">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(uiPrefs[item.key])}
                onChange={(e) => saveUiPrefs({ ...uiPrefs, [item.key]: e.target.checked })}
                className="h-4 w-4 accent-[#171717]"
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
