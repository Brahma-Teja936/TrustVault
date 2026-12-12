import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Modal } from "../common/Modal";
import { Avatar } from "../common/Avatar";
import { Button } from "../common/Button";
import { FormInput, FormSelect } from "../common/FormControls";
import { profileSchema } from "../../schemas/validationSchemas";
import { profileService } from "../../services/profileService";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { extractErrorMessage } from "../../utils/format";

const STATES_BY_COUNTRY = {
  "United States": ["California", "New York", "Texas", "Washington", "Massachusetts"],
  India: ["Telangana", "Karnataka", "Maharashtra", "Delhi", "Tamil Nadu", "Andhra Pradesh"],
  "United Kingdom": ["London", "Manchester", "Edinburgh", "Bristol"],
  Canada: ["Ontario", "British Columbia", "Quebec", "Alberta"],
  Germany: ["Berlin", "Bavaria", "Hesse", "Hamburg"],
};

export function EditProfileModal({ open, onClose }) {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const fileInputRef = useRef(null);
  const [photoUrl, setPhotoUrl] = useState("");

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
      displayName: user?.full_name || user?.name || "",
      email: user?.email || "",
      country: user?.country || "United States",
      state: user?.state || "California",
      phone: user?.phone || "",
    },
  });

  const selectedCountry = watch("country");
  const stateOptions = STATES_BY_COUNTRY[selectedCountry] || ["Other"];

  useEffect(() => {
    if (!open || !user) return;
    const saved = profileService.getLocalPreferences(user.id);
    setPhotoUrl(saved.photoDataUrl || "");
    reset({
      displayName: user.full_name || user.name || "",
      email: user.email || "",
      country: user.country || saved.country || "United States",
      state: user.state || saved.state || "California",
      phone: user.phone ?? saved.phone ?? "",
    });
  }, [open, user, reset]);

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

  const onSubmit = async (values) => {
    try {
      const updatedUser = await profileService.updateProfile(user?.id, values);
      if (updatedUser) {
        updateUser(updatedUser);
      }
      toast.success("Profile updated.");
      onClose?.();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Unable to update profile."));
    }
  };

  return (
    <Modal open={open} title="Edit Profile" onClose={onClose} maxWidthClass="max-w-lg">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="flex items-center gap-4">
          <Avatar name={watch("displayName") || user?.name} src={photoUrl} size="lg" />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handlePhotoPick}
            className="hidden"
          />
          <Button
            type="button"
            variant="soft"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
          >
            Update Photo
          </Button>
        </div>

        <FormInput
          id="modal-edit-display-name"
          label="Display name"
          error={errors.displayName?.message}
          {...register("displayName")}
        />

        <FormInput
          id="modal-edit-email"
          label="Email address"
          type="email"
          readOnly
          className="bg-[#FAFAFA] text-[#525252] cursor-not-allowed"
          error={errors.email?.message}
          {...register("email")}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormSelect
            id="modal-edit-country"
            label="Country"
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
            id="modal-edit-state"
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
          id="modal-edit-phone"
          label="Phone Number"
          placeholder="+1 (555) 010-2030"
          error={errors.phone?.message}
          {...register("phone")}
        />

        <div className="flex justify-end gap-2.5 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
