import { useState } from "react";
import { Eye, EyeOff, Lock } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { authService } from "../../services/authService";
import { FormInput } from "../common/FormControls";
import { Button } from "../common/Button";
import { extractErrorMessage } from "../../utils/format";

export function ChangePasswordPanel() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const sq = user?.security_questions;
  const isConfigured = Boolean(user?.security_questions_configured || sq?.configured);

  const [currentPassword, setCurrentPassword] = useState("");
  const [preAns, setPreAns] = useState("");
  const [customAns, setCustomAns] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (!currentPassword || !preAns.trim() || !customAns.trim() || !newPassword || !confirmPassword) {
      setError("All fields including both security answers are required.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      await authService.changePassword({
        current_password: currentPassword,
        predefined_answer: preAns,
        custom_answer: customAns,
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      updateUser(null);
      toast.success("Password changed successfully. All sessions invalidated — please sign in again.");
      navigate("/login", { replace: true });
    } catch (err) {
      const msg = extractErrorMessage(err, "Unable to change password.");
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#EBEBEB] bg-white p-7 shadow-2xs space-y-4">
      <div className="flex items-center gap-2 text-base font-semibold text-[#171717]">
        <Lock className="w-4 h-4" />
        <h2>Change Password</h2>
      </div>

      {!isConfigured ? (
        <p className="text-xs text-[#6B7280] leading-relaxed">
          Configure your two security questions above before changing your password. Both security answers are verified alongside your current password.
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}

          <FormInput
            id="cp-current-password"
            label="Current password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />

          <FormInput
            id="cp-predefined-answer"
            label={`Predefined question: ${sq?.predefined_question}`}
            type="password"
            autoComplete="off"
            placeholder="Answer to your predefined question"
            value={preAns}
            onChange={(e) => setPreAns(e.target.value)}
          />

          <FormInput
            id="cp-custom-answer"
            label={`Custom question: ${sq?.custom_question}`}
            type="password"
            autoComplete="off"
            placeholder="Answer to your custom question"
            value={customAns}
            onChange={(e) => setCustomAns(e.target.value)}
          />

          <FormInput
            id="cp-new-password"
            label="New password"
            type={showNew ? "text" : "password"}
            autoComplete="new-password"
            placeholder="Min 8 chars, uppercase, lowercase & number"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            rightSlot={
              <button
                type="button"
                onClick={() => setShowNew((v) => !v)}
                className="text-[#737373] hover:text-[#171717] cursor-pointer"
                aria-label={showNew ? "Hide password" : "Show password"}
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            }
          />

          <FormInput
            id="cp-confirm-password"
            label="Confirm new password"
            type={showNew ? "text" : "password"}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />

          <Button type="submit" disabled={submitting}>
            {submitting ? "Updating Password..." : "Update Password"}
          </Button>
        </form>
      )}
    </div>
  );
}
