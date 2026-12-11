import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, Mail, ShieldAlert, ShieldCheck } from "lucide-react";
import { authService } from "../../services/authService";
import { useToast } from "../../context/ToastContext";
import { FormInput } from "../../components/common/FormControls";
import { Button } from "../../components/common/Button";
import { extractErrorMessage } from "../../utils/format";

export function ForgotPasswordPage() {
  const toast = useToast();
  const navigate = useNavigate();

  // step: "email" -> "questions" -> "reset"
  const [step, setStep] = useState("email");
  const [email, setEmail] = useState("");
  const [questions, setQuestions] = useState(null);
  const [preAns, setPreAns] = useState("");
  const [customAns, setCustomAns] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPw, setShowPw] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);

  const handleLookupEmail = async (e) => {
    e.preventDefault();
    setError("");
    setStatusMessage("");
    setLocked(false);
    const trimmed = email.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError("Please enter a valid work email address.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await authService.forgotPassword(trimmed);
      if (res?.eligible && res?.questions) {
        setQuestions(res.questions);
        setPreAns("");
        setCustomAns("");
        setStep("questions");
      } else {
        setStatusMessage(
          res?.message ||
            "If this account is eligible for recovery, please answer both configured security questions."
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

  const handleVerifyAnswers = async (e) => {
    e.preventDefault();
    setError("");
    if (!preAns.trim() || !customAns.trim()) {
      setError("Please answer both security questions.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await authService.verifyRecoveryAnswers({
        email: email.trim(),
        predefined_answer: preAns,
        custom_answer: customAns,
      });
      if (res?.verified && res?.reset_token) {
        setResetToken(res.reset_token);
        setPreAns("");
        setCustomAns("");
        setStep("reset");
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

  const handleCompleteReset = async (e) => {
    e.preventDefault();
    setError("");
    if (!newPassword || newPassword !== confirmPassword) {
      setError("Passwords must match and meet security policy (8+ chars, upper, lower, digit).");
      return;
    }
    setSubmitting(true);
    try {
      await authService.resetPassword({
        email: email.trim(),
        reset_token: resetToken,
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      toast.success("Password reset successfully. Please sign in with your new password.");
      navigate("/login", { replace: true });
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to reset password."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F5F5F5] p-4">
      <div className="w-full max-w-[440px] rounded-2xl border border-[#EBEBEB] bg-white p-8 shadow-2xs">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#171717] text-white">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[#171717] leading-tight">
              Account Password Recovery
            </h1>
            <p className="text-xs text-[#737373]">
              {step === "email" && "Enter your account email to load security questions"}
              {step === "questions" && "Answer both configured security questions"}
              {step === "reset" && "Create a new strong account password"}
            </p>
          </div>
        </div>

        {statusMessage && (
          <div className="mb-4 rounded-xl border border-[#B6D4EF] bg-[#F0F6FB] px-3.5 py-2.5 text-xs text-sky-900">
            {statusMessage}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
              locked
                ? "border-rose-200 bg-[#FFF2F0] text-rose-800"
                : "border-amber-200 bg-[#FBF8E9] text-amber-900"
            }`}
          >
            {locked && <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />}
            <span>{error}</span>
          </div>
        )}

        {step === "email" && (
          <form onSubmit={handleLookupEmail} className="space-y-4">
            <FormInput
              id="forgot-email"
              label="Work email"
              type="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Button type="submit" disabled={submitting} className="w-full py-2.5">
              <Mail className="w-4 h-4" />
              {submitting ? "Checking..." : "Continue to Security Questions"}
            </Button>
          </form>
        )}

        {step === "questions" && questions && (
          <form onSubmit={handleVerifyAnswers} className="space-y-4">
            <FormInput
              id="recover-predefined-ans"
              label={questions.predefined_question}
              type="password"
              autoComplete="off"
              placeholder="Enter answer to predefined question"
              value={preAns}
              onChange={(e) => setPreAns(e.target.value)}
            />
            <FormInput
              id="recover-custom-ans"
              label={questions.custom_question}
              type="password"
              autoComplete="off"
              placeholder="Enter answer to custom question"
              value={customAns}
              onChange={(e) => setCustomAns(e.target.value)}
            />
            <div className="flex gap-2.5 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setStep("email");
                  setError("");
                }}
              >
                Back
              </Button>
              <Button type="submit" disabled={submitting || locked} className="flex-1 py-2.5">
                <Lock className="w-4 h-4" />
                {submitting ? "Verifying..." : "Verify Security Answers"}
              </Button>
            </div>
          </form>
        )}

        {step === "reset" && (
          <form onSubmit={handleCompleteReset} className="space-y-4">
            <FormInput
              id="recover-new-pw"
              label="New password"
              type={showPw ? "text" : "password"}
              placeholder="Min 8 chars, upper, lower & number"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              rightSlot={
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  className="text-[#737373] hover:text-[#171717] cursor-pointer"
                  aria-label={showPw ? "Hide password" : "Show password"}
                >
                  {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              }
            />
            <FormInput
              id="recover-confirm-pw"
              label="Confirm new password"
              type={showPw ? "text" : "password"}
              placeholder="Re-enter new password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
            <Button type="submit" disabled={submitting} className="w-full py-2.5">
              <KeyRound className="w-4 h-4" />
              {submitting ? "Updating Password..." : "Reset Password"}
            </Button>
          </form>
        )}

        <div className="mt-6 text-center">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#525252] hover:text-[#171717]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to login
          </Link>
        </div>
      </div>
    </div>
  );
}
