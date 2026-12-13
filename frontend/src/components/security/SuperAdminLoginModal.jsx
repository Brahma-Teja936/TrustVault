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
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { superAdminService } from "../../services/superAdminService";
import { FormInput, FormSelect } from "../common/FormControls";
import { Button } from "../common/Button";
import { extractErrorMessage } from "../../utils/format";

const STEP_LABELS = ["Email", "Password", "Security Check"];

export function SuperAdminLoginModal({ open, onClose }) {
  const { updateUser } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const firstInputRef = useRef(null);

  // step: 1 (Email) | 2 (Password) | "3a" (First-login SQ Setup) | "3b" (Subsequent SQ Verify)
  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [challengeId, setChallengeId] = useState("");

  // Stage 3a (First-login mandatory SQ setup)
  const [questionBank, setQuestionBank] = useState([]);
  const [q1Id, setQ1Id] = useState("saq1");
  const [a1Setup, setA1Setup] = useState("");
  const [q2Id, setQ2Id] = useState("saq2");
  const [a2Setup, setA2Setup] = useState("");

  // Stage 3b (Subsequent login verification)
  const [assignedQuestions, setAssignedQuestions] = useState([]);
  const [a1Verify, setA1Verify] = useState("");
  const [a2Verify, setA2Verify] = useState("");

  const resetState = () => {
    setStep(1);
    setSubmitting(false);
    setError("");
    setLocked(false);
    setEmail("");
    setPassword("");
    setShowPassword(false);
    setChallengeId("");
    setQuestionBank([]);
    setQ1Id("saq1");
    setA1Setup("");
    setQ2Id("saq2");
    setA2Setup("");
    setAssignedQuestions([]);
    setA1Verify("");
    setA2Verify("");
  };

  useEffect(() => {
    if (!open) {
      resetState();
      return;
    }
    const timer = setTimeout(() => {
      firstInputRef.current?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, [open, step]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, submitting, onClose]);

  const handleClose = () => {
    if (submitting) return;
    resetState();
    onClose();
  };

  const handleStage1Submit = async (e) => {
    e.preventDefault();
    setError("");
    setLocked(false);
    if (!email.trim()) {
      setError("Enter the designated Super Admin email address.");
      return;
    }
    setSubmitting(true);
    try {
      const data = await superAdminService.verifyEmail(email.trim());
      setChallengeId(data.challenge_id);
      setStep(2);
    } catch (err) {
      if (err?.response?.status === 429 || err?.response?.status === 423 || err?.response?.data?.locked) setLocked(true);
      setError(extractErrorMessage(err, "Unable to verify Super Admin account."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStage2Submit = async (e) => {
    e.preventDefault();
    setError("");
    setLocked(false);
    if (!password) {
      setError("Enter your Super Admin password.");
      return;
    }
    setSubmitting(true);
    try {
      const data = await superAdminService.verifyPassword(challengeId, password);
      setChallengeId(data.challenge_id);
      if (data.mode === "setup") {
        const bank = data.question_bank || [];
        setQuestionBank(bank);
        if (bank.length >= 2) {
          setQ1Id(bank[0].id);
          setQ2Id(bank[1].id);
        }
        setStep("3a");
      } else {
        setAssignedQuestions(data.questions || []);
        setStep("3b");
      }
    } catch (err) {
      if (err?.response?.status === 429 || err?.response?.status === 423 || err?.response?.data?.locked) setLocked(true);
      setError(extractErrorMessage(err, "Invalid Super Admin password."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStage3SetupSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (q1Id === q2Id) {
      setError("Please select two distinct security questions.");
      return;
    }
    if (a1Setup.trim().length < 2 || a2Setup.trim().length < 2) {
      setError("Both answers must be at least 2 characters.");
      return;
    }
    setSubmitting(true);
    try {
      const data = await superAdminService.setupSecurityQuestions({
        challenge_id: challengeId,
        question1_id: q1Id,
        answer1: a1Setup.trim(),
        question2_id: q2Id,
        answer2: a2Setup.trim(),
      });
      updateUser(data.user);
      toast.success("Security questions configured. Super Admin portal unlocked.");
      resetState();
      onClose();
      navigate("/super-admin", { replace: true });
    } catch (err) {
      if (err?.response?.status === 429 || err?.response?.status === 423 || err?.response?.data?.locked) setLocked(true);
      setError(extractErrorMessage(err, "Failed to configure security questions."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStage3VerifySubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (!a1Verify.trim() || !a2Verify.trim()) {
      setError("Answer both security verification questions.");
      return;
    }
    setSubmitting(true);
    try {
      const data = await superAdminService.verifySecurityQuestions({
        challenge_id: challengeId,
        answer1: a1Verify.trim(),
        answer2: a2Verify.trim(),
      });
      updateUser(data.user);
      toast.success("Super Admin identity verified.");
      resetState();
      onClose();
      navigate("/super-admin", { replace: true });
    } catch (err) {
      if (err?.response?.status === 429 || err?.response?.status === 423 || err?.response?.data?.locked) setLocked(true);
      setError(extractErrorMessage(err, "Security question verification failed."));
    } finally {
      setSubmitting(false);
    }
  };

  const activeNumericStep = step === 1 ? 1 : step === 2 ? 2 : 3;

  const subtitle =
    step === 1
      ? "Step 1 of 3 · Verify designated Super Admin email"
      : step === 2
        ? "Step 2 of 3 · Enter Super Admin credentials"
        : step === "3a"
          ? "Step 3 of 3 · Mandatory first-login security question setup"
          : "Step 3 of 3 · Verify both configured security questions";

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sa-login-modal-title"
          onClick={handleClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[460px] overflow-hidden rounded-2xl border border-[#EBEBEB] bg-white shadow-xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-[#F0F0F0] px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAF2FF] text-[#2563EB] border border-[#B6D4EF]">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2 id="sa-login-modal-title" className="text-[15px] font-semibold text-[#171717]">
                    Super Admin Authentication
                  </h2>
                  <p className="text-xs text-[#737373] mt-0.5">{subtitle}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClose}
                disabled={submitting}
                aria-label="Close Super Admin authentication modal"
                className="rounded-lg p-1.5 text-[#737373] hover:bg-[#F5F5F5] hover:text-[#171717] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Progress indicator */}
            <div className="border-b border-[#F5F5F5] bg-[#FAFAFA] px-6 py-3">
              <div className="flex items-center justify-between gap-2">
                {STEP_LABELS.map((label, idx) => {
                  const num = idx + 1;
                  const done = activeNumericStep > num;
                  const active = activeNumericStep === num;
                  return (
                    <div key={label} className="flex items-center gap-2 flex-1 last:flex-none">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold transition-colors ${
                            done
                              ? "bg-emerald-600 text-white"
                              : active
                                ? "bg-[#2563EB] text-white"
                                : "bg-[#EBEBEB] text-[#737373]"
                          }`}
                        >
                          {done ? <CheckCircle2 className="w-3.5 h-3.5" /> : num}
                        </span>
                        <span
                          className={`text-[11px] font-medium whitespace-nowrap ${
                            active || done ? "text-[#171717]" : "text-[#737373]"
                          }`}
                        >
                          {label}
                        </span>
                      </div>
                      {idx < STEP_LABELS.length - 1 && (
                        <div className={`h-px flex-1 ${done ? "bg-emerald-500" : "bg-[#E5E5E5]"}`} />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Body */}
            <div className="px-6 py-5 max-h-[74vh] overflow-y-auto">
              {error && (
                <div
                  role="alert"
                  className={`mb-4 flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                    locked
                      ? "border-rose-300 bg-rose-50 text-rose-800"
                      : "border-rose-200 bg-[#FFF2F0] text-rose-700"
                  }`}
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {step === 1 && (
                <form onSubmit={handleStage1Submit} className="space-y-4">
                  <div className="rounded-xl border border-[#B6D4EF] bg-[#F0F6FB] p-3 text-xs text-sky-900 leading-relaxed">
                    Restricted administrative gateway. Enter the single provisioned Super Admin email to initiate multi-stage challenge verification.
                  </div>

                  <FormInput
                    ref={firstInputRef}
                    id="sa-auth-email"
                    label="Super Admin email"
                    type="email"
                    autoComplete="username"
                    placeholder="superadmin@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={submitting || locked}
                  />

                  <div className="flex items-center justify-between gap-2 pt-2">
                    <Link
                      to="/super-admin/forgot-password"
                      onClick={() => resetState()}
                      className="text-xs font-medium text-[#171717] hover:underline"
                    >
                      Forgot password?
                    </Link>
                    <div className="flex items-center gap-2">
                      <Button type="button" variant="secondary" onClick={handleClose} disabled={submitting}>
                        Cancel
                      </Button>
                      <Button type="submit" disabled={submitting || locked}>
                        <Mail className="w-4 h-4" />
                        {submitting ? "Checking..." : "Continue"}
                      </Button>
                    </div>
                  </div>
                </form>
              )}

              {step === 2 && (
                <form onSubmit={handleStage2Submit} className="space-y-4">
                  <div className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] px-3.5 py-2.5 text-xs text-[#525252]">
                    Verifying credentials for <span className="font-semibold text-[#171717]">{email}</span>
                  </div>

                  <FormInput
                    ref={firstInputRef}
                    id="sa-auth-password"
                    label="Super Admin password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Enter password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={submitting || locked}
                    rightSlot={
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="text-[#737373] hover:text-[#171717] cursor-pointer"
                        aria-label={showPassword ? "Hide password" : "Show password"}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    }
                  />

                  <div className="flex items-center justify-end text-xs">
                    <Link
                      to={`/super-admin/forgot-password${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
                      onClick={() => resetState()}
                      className="font-medium text-[#171717] hover:underline"
                    >
                      Forgot password?
                    </Link>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setError("");
                        setPassword("");
                        setStep(1);
                      }}
                      disabled={submitting}
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Back
                    </Button>
                    <Button type="submit" disabled={submitting || locked}>
                      <Lock className="w-4 h-4" />
                      {submitting ? "Verifying..." : "Verify Password"}
                    </Button>
                  </div>
                </form>
              )}

              {step === "3a" && (
                <form onSubmit={handleStage3SetupSubmit} className="space-y-4">
                  <div className="rounded-xl border border-[#B6D4EF] bg-[#F0F6FB] p-3 text-xs text-sky-900 leading-relaxed">
                    First-time Super Admin sign-in detected. Select and answer two distinct security questions to complete enrollment. This step is mandatory before accessing the console.
                  </div>

                  <FormSelect
                    ref={firstInputRef}
                    id="sa-sq-q1"
                    label="Security Question 1"
                    value={q1Id}
                    onChange={(e) => setQ1Id(e.target.value)}
                    disabled={submitting}
                  >
                    {questionBank.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.prompt}
                      </option>
                    ))}
                  </FormSelect>

                  <FormInput
                    id="sa-sq-a1"
                    label="Answer 1"
                    type="text"
                    autoComplete="off"
                    placeholder="Enter your answer"
                    value={a1Setup}
                    onChange={(e) => setA1Setup(e.target.value)}
                    disabled={submitting}
                  />

                  <FormSelect
                    id="sa-sq-q2"
                    label="Security Question 2"
                    value={q2Id}
                    onChange={(e) => setQ2Id(e.target.value)}
                    disabled={submitting}
                  >
                    {questionBank.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.prompt}
                      </option>
                    ))}
                  </FormSelect>

                  <FormInput
                    id="sa-sq-a2"
                    label="Answer 2"
                    type="text"
                    autoComplete="off"
                    placeholder="Enter your second answer"
                    value={a2Setup}
                    onChange={(e) => setA2Setup(e.target.value)}
                    disabled={submitting}
                  />

                  <div className="flex items-center justify-end gap-2 pt-2">
                    <Button type="button" variant="secondary" onClick={handleClose} disabled={submitting}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={submitting}>
                      <KeyRound className="w-4 h-4" />
                      {submitting ? "Completing Setup..." : "Save & Enter Console"}
                    </Button>
                  </div>
                </form>
              )}

              {step === "3b" && (
                <form onSubmit={handleStage3VerifySubmit} className="space-y-4">
                  <div className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-3 text-xs text-[#525252]">
                    Answer both registered security questions. Three consecutive incorrect attempts will lock Super Admin authentication for 15 minutes.
                  </div>

                  {assignedQuestions[0] && (
                    <FormInput
                      ref={firstInputRef}
                      id="sa-verify-a1"
                      label={assignedQuestions[0].prompt}
                      type="text"
                      autoComplete="off"
                      placeholder="Answer 1"
                      value={a1Verify}
                      onChange={(e) => setA1Verify(e.target.value)}
                      disabled={submitting || locked}
                    />
                  )}

                  {assignedQuestions[1] && (
                    <FormInput
                      id="sa-verify-a2"
                      label={assignedQuestions[1].prompt}
                      type="text"
                      autoComplete="off"
                      placeholder="Answer 2"
                      value={a2Verify}
                      onChange={(e) => setA2Verify(e.target.value)}
                      disabled={submitting || locked}
                    />
                  )}

                  <div className="flex items-center justify-between pt-2">
                    <Button type="button" variant="secondary" onClick={handleClose} disabled={submitting}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={submitting || locked}>
                      <ShieldCheck className="w-4 h-4" />
                      {submitting ? "Verifying..." : "Unlock Super Admin"}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
