import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { authService } from "../../services/authService";
import { superAdminService } from "../../services/superAdminService";
import { FormInput } from "../common/FormControls";
import { Button } from "../common/Button";
import { ConfirmDialog } from "../common/ConfirmDialog";
import { extractErrorMessage } from "../../utils/format";

function evaluatePasswordStrength(pw = "") {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Z]/.test(pw)) score += 1;
  if (/[a-z]/.test(pw)) score += 1;
  if (/[0-9]/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;
  if (score <= 2) return { label: "Weak", color: "bg-rose-400", width: "w-1/3" };
  if (score <= 4) return { label: "Good", color: "bg-[#F5DF91]", width: "w-2/3" };
  return { label: "Strong", color: "bg-emerald-500", width: "w-full" };
}

function validatePasswordPolicy(pw = "") {
  if (pw.length < 8 || pw.length > 128) {
    return "Password must be between 8 and 128 characters.";
  }
  if (!/[A-Z]/.test(pw)) return "Password must contain at least one uppercase letter.";
  if (!/[a-z]/.test(pw)) return "Password must contain at least one lowercase letter.";
  if (!/[0-9]/.test(pw)) return "Password must contain at least one digit.";
  return "";
}

const STEP_LABELS = {
  update: ["Password", "Security", "New Password", "Complete"],
  forgot: ["Account", "Security", "New Password", "Complete"],
};

const STEP_SUBTITLES = {
  update: {
    1: "Step 1 of 4 · Verify your current account password",
    2: "Step 2 of 4 · Answer both configured security questions",
    3: "Step 3 of 4 · Create and confirm your new password",
    4: "Step 4 of 4 · Password update complete",
  },
  forgot: {
    1: "Step 1 of 4 · Enter your registered email address",
    2: "Step 2 of 4 · Answer both configured security questions",
    3: "Step 3 of 4 · Set and confirm your new password",
    4: "Step 4 of 4 · Password recovery complete",
  },
};

export function PasswordWorkflowModal({
  open,
  mode = "update", // "update" | "forgot"
  accountScope = "user", // "user" | "super_admin"
  defaultEmail = "",
  onClose,
  onForgotCompleteToLogin,
}) {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const firstInputRef = useRef(null);
  const recoveryService = accountScope === "super_admin" ? superAdminService : authService;

  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [locked, setLocked] = useState(false);

  // Update Password fields
  const [currentPassword, setCurrentPassword] = useState("");
  const [showCurrentPw, setShowCurrentPw] = useState(false);

  // Forgot Password fields
  const [email, setEmail] = useState(defaultEmail || user?.email || "");
  const [challengeId, setChallengeId] = useState("");
  const [questions, setQuestions] = useState(null);
  const [resetToken, setResetToken] = useState("");

  // Shared Step 2 (security answers) & Step 3 (new password)
  const [preAns, setPreAns] = useState("");
  const [customAns, setCustomAns] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPw, setShowNewPw] = useState(false);

  // Recovery cancel confirmation dialog
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [discarding, setDiscarding] = useState(false);

  const sqStatus = user?.security_questions;
  const userSqConfigured = Boolean(
    user?.security_questions_configured || sqStatus?.configured
  );

  const clearSensitiveState = () => {
    setStep(1);
    setSubmitting(false);
    setError("");
    setInfoMsg("");
    setLocked(false);
    setCurrentPassword("");
    setShowCurrentPw(false);
    setEmail(defaultEmail || user?.email || "");
    setChallengeId("");
    setQuestions(null);
    setResetToken("");
    setPreAns("");
    setCustomAns("");
    setNewPassword("");
    setConfirmPassword("");
    setShowNewPw(false);
    setCancelConfirmOpen(false);
    setDiscarding(false);
  };

  useEffect(() => {
    if (open) {
      clearSensitiveState();
      const timer = setTimeout(() => firstInputRef.current?.focus(), 60);
      return () => clearTimeout(timer);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !submitting && !discarding) {
        if (cancelConfirmOpen) {
          setCancelConfirmOpen(false);
        } else if (step === 4) {
          handleStep4Done();
        } else {
          handleRequestCancel();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, submitting, discarding, cancelConfirmOpen, step, mode]);

  const handleRequestCancel = () => {
    if (submitting || discarding) return;
    if (step === 4) {
      handleStep4Done();
      return;
    }
    if (mode === "forgot") {
      setCancelConfirmOpen(true);
      return;
    }
    clearSensitiveState();
    onClose?.();
  };

  const handleConfirmDiscardRecovery = async () => {
    if (discarding) return;
    setDiscarding(true);
    try {
      if (email.trim() || resetToken || challengeId) {
        await recoveryService.cancelForgotPasswordRecovery({
          email: email.trim(),
          reset_token: resetToken || undefined,
          challenge_id: challengeId || undefined,
        });
      }
    } catch {
      // Even if network fails, clear client state cleanly
    } finally {
      clearSensitiveState();
      onClose?.();
    }
  };

  const handleStep4Done = () => {
    const isForgot = mode === "forgot";
    clearSensitiveState();
    if (isForgot) {
      updateUser(null);
      onClose?.();
      onForgotCompleteToLogin?.();
    } else {
      onClose?.();
    }
  };

  const handleStep1Submit = async (e) => {
    e.preventDefault();
    setError("");
    setInfoMsg("");
    setLocked(false);

    if (mode === "update") {
      if (!currentPassword) {
        setError("Current password is required.");
        return;
      }
      setSubmitting(true);
      try {
        await authService.verifyCurrentPasswordForChange(currentPassword);
        setQuestions({
          predefined_question: sqStatus?.predefined_question,
          custom_question: sqStatus?.custom_question,
        });
        setPreAns("");
        setCustomAns("");
        setStep(2);
      } catch (err) {
        setError(extractErrorMessage(err, "Current password could not be verified."));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Forgot Password Step 1 — Identify Account
    const trimmed = email.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError("Please enter a valid registered email address.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await recoveryService.forgotPassword(trimmed);
      if (res?.eligible && res?.questions) {
        setQuestions(res.questions);
        setChallengeId(res.challenge_id || "");
        setPreAns("");
        setCustomAns("");
        setStep(2);
      } else {
        setInfoMsg(
          res?.message ||
            (accountScope === "super_admin"
              ? "If this account is eligible for Super Admin recovery, please answer both configured security questions."
              : "If this account is eligible for recovery, please answer both configured security questions.")
        );
      }
    } catch (err) {
      if (err?.response?.status === 429 || err?.response?.data?.locked) {
        setLocked(true);
      }
      setError(extractErrorMessage(err, "Unable to process password recovery request."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStep2Submit = async (e) => {
    e.preventDefault();
    setError("");
    if (!preAns.trim() || !customAns.trim()) {
      setError("Please answer both security questions.");
      return;
    }
    setSubmitting(true);
    try {
      if (mode === "update") {
        await authService.verifySecurityAnswersForChange({
          predefined_answer: preAns,
          custom_answer: customAns,
        });
        setNewPassword("");
        setConfirmPassword("");
        setStep(3);
      } else {
        const res = await recoveryService.verifyRecoveryAnswers({
          email: email.trim(),
          predefined_answer: preAns,
          custom_answer: customAns,
          answer1: preAns,
          answer2: customAns,
          challenge_id: challengeId || undefined,
        });
        if (res?.verified && res?.reset_token) {
          setResetToken(res.reset_token);
          setNewPassword("");
          setConfirmPassword("");
          setStep(3);
        }
      }
    } catch (err) {
      if (err?.response?.status === 429 || err?.response?.data?.locked) {
        setLocked(true);
      }
      setError(extractErrorMessage(err, "Unable to verify security answers."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStep3Submit = async (e) => {
    e.preventDefault();
    setError("");
    const policyErr = validatePasswordPolicy(newPassword);
    if (policyErr) {
      setError(policyErr);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      if (mode === "update") {
        await authService.changePassword({
          current_password: currentPassword,
          predefined_answer: preAns,
          custom_answer: customAns,
          new_password: newPassword,
          confirm_password: confirmPassword,
        });
        toast.success("Your password has been updated successfully.");
        setCurrentPassword("");
        setPreAns("");
        setCustomAns("");
        setNewPassword("");
        setConfirmPassword("");
        setStep(4);
      } else {
        await recoveryService.resetPassword({
          email: email.trim(),
          reset_token: resetToken,
          new_password: newPassword,
          confirm_password: confirmPassword,
        });
        toast.success("Your password has been reset successfully.");
        setPreAns("");
        setCustomAns("");
        setNewPassword("");
        setConfirmPassword("");
        setResetToken("");
        setChallengeId("");
        setStep(4);
      }
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to save new password."));
    } finally {
      setSubmitting(false);
    }
  };

  const strength = evaluatePasswordStrength(newPassword);
  const labels = STEP_LABELS[mode] || STEP_LABELS.update;
  const subtitle = STEP_SUBTITLES[mode]?.[step] || "";
  const title =
    mode === "update"
      ? "Update Password"
      : accountScope === "super_admin"
        ? "Super Admin Forgot Password"
        : "Forgot Password";

  const stepSubmitHandler =
    step === 1 ? handleStep1Submit : step === 2 ? handleStep2Submit : handleStep3Submit;

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            key="pw-workflow-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pw-workflow-modal-title"
            data-testid="password-workflow-modal"
            data-workflow-mode={mode}
            onClick={(e) => {
              if (e.target === e.currentTarget) handleRequestCancel();
            }}
          >
            <motion.div
              key="pw-workflow-card"
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.98 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="w-full max-w-[480px] rounded-2xl border border-[#EBEBEB] bg-white shadow-xl overflow-hidden flex flex-col"
            >
              {/* Identical Header */}
              <div className="flex items-center justify-between border-b border-[#EBEBEB] px-6 py-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#171717] text-white shrink-0">
                    {mode === "update" ? (
                      <Lock className="w-4 h-4" />
                    ) : (
                      <KeyRound className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3
                      id="pw-workflow-modal-title"
                      className="text-base font-semibold text-[#171717] leading-tight"
                    >
                      {title}
                    </h3>
                    <p className="text-xs text-[#6B7280] mt-0.5 truncate">{subtitle}</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={submitting || discarding}
                  onClick={handleRequestCancel}
                  className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F5F5F5] hover:text-[#171717] disabled:opacity-40 cursor-pointer shrink-0"
                  aria-label="Close popup"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Identical 4-Step Progress Bar & Step Indicators */}
              <div className="px-6 pt-4 pb-3 border-b border-[#F2F2F2] bg-[#FAFAFA]/70 space-y-2.5">
                <div className="grid grid-cols-4 gap-1.5">
                  {labels.map((lbl, idx) => {
                    const num = idx + 1;
                    const active = step === num;
                    const completed = step > num;
                    return (
                      <div key={lbl} className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold shrink-0 transition-colors ${
                            completed
                              ? "bg-emerald-600 text-white"
                              : active
                              ? "bg-[#171717] text-white"
                              : "bg-[#E5E5E5] text-[#737373]"
                          }`}
                        >
                          {num}
                        </span>
                        <span
                          className={`text-[11px] truncate ${
                            active || completed
                              ? "font-semibold text-[#171717]"
                              : "font-medium text-[#8C8C8C]"
                          }`}
                        >
                          {lbl}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="h-1 w-full rounded-full bg-[#EBEBEB] overflow-hidden">
                  <motion.div
                    className="h-full bg-[#171717]"
                    initial={false}
                    animate={{ width: `${(step / 4) * 100}%` }}
                    transition={{ duration: 0.25, ease: "easeOut" }}
                  />
                </div>
              </div>

              {/* Identical Body Geometry across both workflows */}
              {step < 4 ? (
                <form onSubmit={stepSubmitHandler} className="flex flex-col flex-1">
                  <div className="px-6 py-5 min-h-[260px] flex flex-col justify-start space-y-4">
                    {infoMsg && (
                      <div className="rounded-xl border border-[#B6D4EF] bg-[#F0F6FB] px-3.5 py-2.5 text-xs text-sky-900">
                        {infoMsg}
                      </div>
                    )}

                    {error && (
                      <div
                        role="alert"
                        className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                          locked
                            ? "border-rose-200 bg-[#FFF2F0] text-rose-800"
                            : "border-rose-200 bg-[#FFF2F0] text-rose-700"
                        }`}
                      >
                        {locked && <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />}
                        <span>{error}</span>
                      </div>
                    )}

                    <AnimatePresence mode="wait">
                      {step === 1 && (
                        <motion.div
                          key={`${mode}-step1`}
                          initial={{ opacity: 0, x: 10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -10 }}
                          transition={{ duration: 0.15 }}
                          className="space-y-4"
                        >
                          {mode === "update" ? (
                            <>
                              <p className="text-xs text-[#6B7280] leading-relaxed">
                                Enter your current TrustVault password to begin. You will verify both security questions next.
                              </p>
                              <FormInput
                                ref={firstInputRef}
                                id="pw-modal-current-password"
                                label="Current password"
                                type={showCurrentPw ? "text" : "password"}
                                autoComplete="current-password"
                                placeholder="Enter your current password"
                                value={currentPassword}
                                onChange={(e) => setCurrentPassword(e.target.value)}
                                rightSlot={
                                  <button
                                    type="button"
                                    onClick={() => setShowCurrentPw((v) => !v)}
                                    className="text-[#737373] hover:text-[#171717] cursor-pointer"
                                    aria-label={showCurrentPw ? "Hide password" : "Show password"}
                                  >
                                    {showCurrentPw ? (
                                      <EyeOff className="w-4 h-4" />
                                    ) : (
                                      <Eye className="w-4 h-4" />
                                    )}
                                  </button>
                                }
                              />
                            </>
                          ) : (
                            <>
                              <p className="text-xs text-[#6B7280] leading-relaxed">
                                {accountScope === "super_admin"
                                  ? "Enter the registered Super Admin email address to retrieve your two configured security questions."
                                  : "Enter the email address registered with your TrustVault account to retrieve your two configured security questions."}
                              </p>
                              <FormInput
                                ref={firstInputRef}
                                id="pw-modal-recovery-email"
                                label="Registered email address"
                                type="email"
                                autoComplete="email"
                                placeholder="name@company.com"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                              />
                            </>
                          )}
                        </motion.div>
                      )}

                      {step === 2 && (
                        <motion.div
                          key={`${mode}-step2`}
                          initial={{ opacity: 0, x: 10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -10 }}
                          transition={{ duration: 0.15 }}
                          className="space-y-4"
                        >
                          <p className="text-xs text-[#6B7280] leading-relaxed">
                            Answer both configured security questions. Stored answers are never revealed.
                          </p>
                          <FormInput
                            id="pw-modal-predefined-answer"
                            label={
                              questions?.q1_text ||
                              questions?.predefined_question ||
                              "Predefined security question"
                            }
                            type="password"
                            autoComplete="off"
                            placeholder="Answer to security question 1"
                            value={preAns}
                            onChange={(e) => setPreAns(e.target.value)}
                          />
                          <FormInput
                            id="pw-modal-custom-answer"
                            label={
                              questions?.q2_text ||
                              questions?.custom_question ||
                              "Custom security question"
                            }
                            type="password"
                            autoComplete="off"
                            placeholder="Answer to security question 2"
                            value={customAns}
                            onChange={(e) => setCustomAns(e.target.value)}
                          />
                        </motion.div>
                      )}

                      {step === 3 && (
                        <motion.div
                          key={`${mode}-step3`}
                          initial={{ opacity: 0, x: 10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -10 }}
                          transition={{ duration: 0.15 }}
                          className="space-y-4"
                        >
                          <div>
                            <FormInput
                              id="pw-modal-new-password"
                              label="New password"
                              type={showNewPw ? "text" : "password"}
                              autoComplete="new-password"
                              placeholder="Min 8 chars, uppercase, lowercase & number"
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              rightSlot={
                                <button
                                  type="button"
                                  onClick={() => setShowNewPw((v) => !v)}
                                  className="text-[#737373] hover:text-[#171717] cursor-pointer"
                                  aria-label={showNewPw ? "Hide password" : "Show password"}
                                >
                                  {showNewPw ? (
                                    <EyeOff className="w-4 h-4" />
                                  ) : (
                                    <Eye className="w-4 h-4" />
                                  )}
                                </button>
                              }
                            />
                            {newPassword && (
                              <div className="mt-2 space-y-1">
                                <div className="h-1.5 w-full rounded-full bg-[#EFEFEF] overflow-hidden">
                                  <div
                                    className={`h-full transition-all ${strength.color} ${strength.width}`}
                                  />
                                </div>
                                <p className="text-[11px] text-[#737373]">
                                  Password strength: {strength.label}
                                </p>
                              </div>
                            )}
                          </div>

                          <FormInput
                            id="pw-modal-confirm-password"
                            label="Confirm new password"
                            type={showNewPw ? "text" : "password"}
                            autoComplete="new-password"
                            placeholder="Re-enter new password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                          />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Identical Footer Button Layout */}
                  <div className="flex items-center justify-between gap-2.5 border-t border-[#EBEBEB] bg-[#FAFAFA] px-6 py-4">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={submitting || discarding}
                      onClick={handleRequestCancel}
                    >
                      Cancel
                    </Button>

                    <div className="flex items-center gap-2">
                      {step > 1 && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={submitting}
                          onClick={() => {
                            setError("");
                            setStep((s) => Math.max(1, s - 1));
                          }}
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          Back
                        </Button>
                      )}
                      <Button type="submit" disabled={submitting || (step === 2 && locked)}>
                        {step === 1 && (mode === "forgot" ? <Mail className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />)}
                        {submitting
                          ? step === 3
                            ? mode === "update"
                              ? "Updating..."
                              : "Resetting..."
                            : "Verifying..."
                          : step === 3
                          ? mode === "update"
                            ? "Update Password"
                            : "Reset Password"
                          : "Continue"}
                      </Button>
                    </div>
                  </div>
                </form>
              ) : (
                /* Identical Step 4 Success Screen */
                <div className="flex flex-col flex-1">
                  <div className="px-6 py-5 min-h-[260px] flex flex-col items-center justify-center text-center space-y-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700">
                      <CheckCircle2 className="w-6 h-6" />
                    </div>
                    <h4 className="text-base font-semibold text-[#171717]">
                      {mode === "update" ? "Password Updated" : "Password Reset"}
                    </h4>
                    <p className="text-sm text-[#525252] max-w-sm leading-relaxed">
                      {mode === "update"
                        ? "Your password has been updated successfully."
                        : "Your password has been reset successfully. Please sign in using your new password."}
                    </p>
                    <p className="text-xs text-[#737373]">
                      {mode === "update"
                        ? "Your current browser session remains active while all other active sessions were signed out."
                        : "All active sessions have been signed out for your protection."}
                    </p>
                  </div>
                  <div className="flex items-center justify-end border-t border-[#EBEBEB] bg-[#FAFAFA] px-6 py-4">
                    <Button type="button" onClick={handleStep4Done}>
                      {mode === "update" ? "Done" : "Continue to Sign In"}
                    </Button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Recovery Cancellation Confirmation Dialog (Requirement 9) */}
      <ConfirmDialog
        open={cancelConfirmOpen}
        title="Cancel Password Recovery?"
        message="Are you sure you want to cancel password recovery? Your progress will be discarded."
        confirmLabel="Discard Recovery"
        cancelLabel="Continue Recovery"
        confirmVariant="danger"
        loading={discarding}
        onCancel={() => !discarding && setCancelConfirmOpen(false)}
        onConfirm={handleConfirmDiscardRecovery}
      />
    </>
  );
}
