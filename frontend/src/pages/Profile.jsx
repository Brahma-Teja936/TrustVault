import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { profileService } from "../services/profileService";
import { profileSchema } from "../schemas/validationSchemas";
import { Avatar } from "../components/common/Avatar";
import { Button } from "../components/common/Button";
import { FormInput, FormSelect } from "../components/common/FormControls";
import { StatusBadge } from "../components/common/Badges";
import { Tabs } from "../components/common/Tabs";
import { SecurityQuestionsPanel } from "../components/security/SecurityQuestionsPanel";
import { PasswordManagementSection } from "../components/security/PasswordManagementSection";
import { formatDateTime, extractErrorMessage } from "../utils/format";

const PROFILE_TABS = [
  { id: "basic", label: "Profile" },
  { id: "security", label: "Security" },
];

const STATES_BY_COUNTRY = {
  "United States": ["California", "New York", "Texas", "Washington", "Massachusetts"],
  India: ["Telangana", "Karnataka", "Maharashtra", "Delhi", "Tamil Nadu", "Andhra Pradesh"],
  "United Kingdom": ["London", "Manchester", "Edinburgh", "Bristol"],
  Canada: ["Ontario", "British Columbia", "Quebec", "Alberta"],
  Germany: ["Berlin", "Bavaria", "Hesse", "Hamburg"],
};

export function Profile() {
  const { user, updateUser } = useAuth();
  const location = useLocation();
  const toast = useToast();
  const fileInputRef = useRef(null);
  const [photoUrl, setPhotoUrl] = useState("");
  const [activeTab, setActiveTab] = useState(
    location.state?.initialTab === "security" ? "security" : "basic"
  );

  useEffect(() => {
    if (location.state?.initialTab === "security") {
      setActiveTab("security");
    }
  }, [location.state?.initialTab]);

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
        reset({
          displayName: preferences.displayName,
          email: preferences.email,
          country: preferences.country,
          state: preferences.state,
          phone: preferences.phone,
        });
      })
      .catch(() => {
        // Initial form defaults from AuthContext remain intact on transient fetch errors
      });
    return () => {
      active = false;
    };
  }, [reset]);

  const handlePhotoPick = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 1024 * 1024) {
      toast.error("Please select an image file under 1 MB.");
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

  const onSubmit = async (values) => {
    try {
      const updatedUser = await profileService.updateProfile(user?.id, values);
      if (updatedUser) {
        updateUser(updatedUser);
      }
      toast.success("Profile updated.");
    } catch (err) {
      toast.error(extractErrorMessage(err, "Unable to update profile."));
    }
  };

  const stateOptions = STATES_BY_COUNTRY[selectedCountry] || ["Other"];

  return (
    <div className="max-w-[560px] space-y-6">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold text-[#171717] tracking-tight">User Profile</h1>
          <StatusBadge status={user?.is_active} />
        </div>
        <Tabs tabs={PROFILE_TABS} activeTab={activeTab} onChange={setActiveTab} />
      </div>

      {activeTab === "security" ? (
        <div className="space-y-5">
          <PasswordManagementSection />
          <SecurityQuestionsPanel />
        </div>
      ) : (
        /* Reference Screenshot 46 Profile Information Card */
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

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <FormInput
            id="profile-display-name"
            label="Display name"
            error={errors.displayName?.message}
            {...register("displayName")}
          />

          <FormInput
            id="profile-email"
            label="Email address"
            type="email"
            readOnly
            className="bg-[#FAFAFA] text-[#525252] cursor-not-allowed"
            helperText="Account email and role are verified by the backend."
            error={errors.email?.message}
            {...register("email")}
          />

          <FormSelect
            id="profile-country"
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

          <FormSelect id="profile-state" label="State of Residence" error={errors.state?.message} {...register("state")}>
            {stateOptions.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </FormSelect>

          <FormInput
            id="profile-phone"
            label="Phone Number"
            placeholder="+1 (555) 010-2030"
            error={errors.phone?.message}
            {...register("phone")}
          />

          <div className="pt-2 flex items-center justify-between gap-4">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Saving..." : "Save"}
            </Button>
            <span className="text-xs text-[#737373]">
              Role: <strong className="text-[#171717]">{user?.role}</strong> · Last login:{" "}
              {formatDateTime(user?.last_login_at)}
            </span>
          </div>
        </form>
        </div>
      )}
    </div>
  );
}
