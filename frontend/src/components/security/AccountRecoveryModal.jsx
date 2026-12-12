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
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { authService } from "../../services/authService";
import { FormInput, FormSelect } from "../common/FormControls";
import { Button } from "../common/Button";
import { ConfirmDialog } from "../common/ConfirmDialog";
import { extractErrorMessage } from "../../utils/format";

const CUSTOM_QUESTION_VALUE = "__custom__";

const STEP_LABELS = ["Email", "Password", "Verify Identity", "Restored"];

const STEP_SUBTITLES = {
  1: "Step 1 of 4 · Enter your registered account email",
  2: "Step 2 of 4 · Verify your previous account password",
  3: "Step 3 of 4 · Verify your two registered security questions",
  "3b": "Step 3 of 4 · Secure your account before recovery",
  4: "Step 4 of 4 · Account recovery complete",
  "4b": "Security setup complete · Restart recovery to restore account",
};

export function AccountRecoveryModal({ open, onClose, onRecoveredEmail }) {
  const firstInputRef = useRef(null);

  // step: 1 (Email) | 2 (Original Password) | 3 (Verify 2 SQ) | "3b" (Setup missing SQ) | 4 (Restored) | "4b" (SQ Added)
  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);
  const [expired, setExpired] = useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryToken, setRecoveryToken] = useState("");

  // Step 3 (Configured security questions verification)
  const [questions, setQuestions] = useState(null);
  const [answer1, setAnswer1] = useState("");
  const [answer2, setAnswer2] = useState("");

  // Step 3b (Missing security questions registration)
  const [predefinedOptions, setPredefinedOptions] = useState([]);
  const [secondaryOptions, setSecondaryOptions] = useState([]);
  const [setupQ1Id, setSetupQ1Id] = useState("q1");
  const [setupA1, setSetupA1] = useState("");
  const [setupQ2Choice, setSetupQ2Choice] = useState("");
  const [setupCustomQ2, setSetupCustomQ2] = useState("");
  const [setupA2, setSetupA2] = useState("");
  const [setupConfirmA2, setSetupConfirmA2] = useState("");

  // Cancel confirmation dialog
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [discarding, setDiscarding] = useState(false);

  const resetModalState = () => {
    setStep(1);
    setSubmitting(false);
    setError("");
    setLocked(false);
    setExpired(false);
    setEmail("");
    setPassword("");
    setShowPassword(false);
    setRecoveryToken("");
    setQuestions(null);
    setAnswer1("");
    setAnswer2("");
    setPredefinedOptions([]);
    setSecondaryOptions([]);
    setSetupQ1Id("q1");
    setSetupA1("");
    setSetupQ2Choice("");
    setSetupCustomQ2("");
    setSetupA2("");
    setSetupConfirmA2("");
    setCancelConfirmOpen(false);
    setDiscarding(false);
  };

  useEffect(() => {
    if (open) {
      resetModalState();
      const timer = setTimeout(() => firstInputRef.current?.focus(), 60);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [open]);

  const handleDoneToLogin = () => {
    const recoveredAddress = email.trim();
    const shouldPrefill = step === 4 && Boolean(recoveredAddress);
    resetModalState();
    if (shouldPrefill) {
      onRecoveredEmail?.(recoveredAddress);
    }
    onClose?.();
  };

  const handleRequestCancel = () => {
    if (submitting || discarding) return;
    if (step === 4 || step === "4b") {
      handleDoneToLogin();
      return;
    }
    if (step > 1 || recoveryToken) {
      setCancelConfirmOpen(true);
      return;
    }
    resetModalState();
    onClose?.();
  };

  const handleConfirmDiscard = async () => {
    if (discarding) return;
    setDiscarding(true);
    try {
      if (recoveryToken) {
        await authService.cancelAccountRecovery(recoveryToken);
      }
    } catch {
      // Clear local recovery state cleanly even on network failures
    } finally {
      resetModalState();
      onClose?.();
    }
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !submitting && !discarding) {
        if (cancelConfirmOpen) {
          setCancelConfirmOpen(false);
        } else {
          handleRequestCancel();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, submitting, discarding, cancelConfirmOpen, step, recoveryToken]);

  const handleStep1Submit = async (e) => {
    e.preventDefault();
    setError("");
    setLocked(false);
    setExpired(false);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Please enter a valid registered email address.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await authService.startAccountRecovery(trimmedEmail);
      setRecoveryToken(res?.recovery_token || "");
      setPassword("");
      setStep(2);
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to initiate account recovery."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStep2Submit = async (e) => {
    e.preventDefault();
    setError("");
    setLocked(false);
    setExpired(false);

    if (!password) {
      setError("Please enter your original account password.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await authService.verifyRecoveryPassword({
        recovery_token: recoveryToken,
        email: email.trim(),
        password,
      });

      setPassword("");
      setRecoveryToken(res?.step_token || recoveryToken);

      if (res?.needs_security_questions) {
        const preList = res?.predefined_questions || [];
        const secList = res?.secondary_questions || [];
        setPredefinedOptions(preList);
        setSecondaryOptions(secList);
        setSetupQ1Id(preList[0]?.id || "q1");
        setSetupQ2Choice(secList[0]?.question || CUSTOM_QUESTION_VALUE);
        setSetupCustomQ2("");
        setSetupA1("");
        setSetupA2("");
        setSetupConfirmA2("");
        setStep("3b");
      } else {
        setQuestions(res?.questions || null);
        setAnswer1("");
        setAnswer2("");
        setStep(3);
      }
    } catch (err) {
      const status = err?.response?.status;
      const data = err?.response?.data;
      if (status === 429 || data?.locked) setLocked(true);
      if (data?.expired) setExpired(true);
      setError(
        extractErrorMessage(err, "Verification failed. Please check your credentials and recovery eligibility.")
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleStep3VerifyAnswers = async (e) => {
    e.preventDefault();
    setError("");
    setLocked(false);

    if (!answer1.trim() || !answer2.trim()) {
      setError("Both security question answers are required.");
      return;
    }

    setSubmitting(true);
    try {
      await authService.completeAccountRecovery({
        recovery_token: recoveryToken,
        predefined_answer: answer1,
        custom_answer: answer2,
      });
      setAnswer1("");
      setAnswer2("");
      setRecoveryToken("");
      setStep(4);
    } catch (err) {
      const status = err?.response?.status;
      const data = err?.response?.data;
      if (status === 429 || data?.locked) setLocked(true);
      if (data?.expired) setExpired(true);
      setError(extractErrorMessage(err, "Security question verification failed."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStep3bSetupQuestions = async (e) => {
    e.preventDefault();
    setError("");

    const selectedQ1 = predefinedOptions.find((q) => q.id === setupQ1Id)?.question || "";
    const resolvedQ2 = (
      setupQ2Choice === CUSTOM_QUESTION_VALUE ? setupCustomQ2 : setupQ2Choice
    ).trim();

    if (!setupQ1Id || !setupA1.trim()) {
      setError("Please select Security Question 1 and provide Answer 1.");
      return;
    }
    if (!resolvedQ2 || resolvedQ2.length < 8) {
      setError("Please select or write Security Question 2 (at least 8 characters).");
      return;
    }
    if (resolvedQ2.trim().toLowerCase() === selectedQ1.trim().toLowerCase()) {
      setError("Security Question 1 and Security Question 2 must be different.");
      return;
    }
    if (!setupA2.trim() || !setupConfirmA2.trim()) {
      setError("Please enter and confirm Answer 2.");
      return;
    }
    if (
      setupA2.trim().replace(/\s+/g, " ").toLowerCase() !==
      setupConfirmA2.trim().replace(/\s+/g, " ").toLowerCase()
    ) {
      setError("Answer 2 and Confirm Answer 2 do not match.");
      return;
    }

    setSubmitting(true);
    try {
      await authService.setupRecoverySecurityQuestions({
        recovery_token: recoveryToken,
        predefined_id: setupQ1Id,
        predefined_answer: setupA1,
        custom_question: resolvedQ2,
        custom_answer: setupA2,
        confirm_custom_answer: setupConfirmA2,
      });
      setSetupA1("");
      setSetupA2("");
      setSetupConfirmA2("");
      setRecoveryToken("");
      setStep("4b");
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to save security questions."));
    } finally {
      setSubmitting(false);
    }
  };

  const stepSubmitHandler =
    step === 1
      ? handleStep1Submit
      : step === 2
      ? handleStep2Submit
      : step === 3
      ? handleStep3VerifyAnswers
      : handleStep3bSetupQuestions;

  const numericStep = step === "3b" ? 3 : step === "4b" ? 4 : Number(step);

  const modalTitle =
    step === 1
      ? "Recover Your Account"
      : step === 2
      ? "Verify Your Previous Password"
      : step === 3
      ? "Verify Your Identity"
      : step === "3b"
      ? "Secure Your Account Before Recovery"
      : step === "4b"
      ? "Security Questions Added Successfully"
      : "Account Recovery Successful";

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !submitting && !discarding) {
                handleRequestCancel();
              }
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="account-recovery-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="w-full max-w-lg rounded-2xl border border-[#EBEBEB] bg-white shadow-xl overflow-hidden flex flex-col"
            >
              {/* Modal Header */}
              <div className="flex items-start justify-between gap-3 border-b border-[#EBEBEB] px-6 py-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F0F6FB] border border-[#B6D4EF] text-sky-800 shrink-0">
                    <RotateCcw className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3
                      id="account-recovery-modal-title"
                      className="text-base font-semibold text-[#171717] leading-tight"
                    >
                      {modalTitle}
                    </h3>
                    <p className="text-xs text-[#737373] mt-0.5">{STEP_SUBTITLES[step]}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleRequestCancel}
                  disabled={submitting || discarding}
                  className="rounded-lg p-1.5 text-[#737373] hover:bg-[#F5F5F5] hover:text-[#171717] transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                  aria-label="Close modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* 4-Step Progress Indicator matching PasswordWorkflowModal */}
              <div className="border-b border-[#EBEBEB] bg-[#FAFAFA] px-6 py-3">
                <div className="grid grid-cols-4 gap-2 mb-2">
                  {STEP_LABELS.map((lbl, idx) => {
                    const num = idx + 1;
                    const completed = numericStep > num || numericStep === 4;
                    const active = numericStep === num && numericStep < 4;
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
                    animate={{ width: `${(numericStep / 4) * 100}%` }}
                    transition={{ duration: 0.25, ease: "easeOut" }}
                  />
                </div>
              </div>

              {step !== 4 && step !== "4b" ? (
                <form onSubmit={stepSubmitHandler} className="flex flex-col flex-1">
                  <div className="px-6 py-5 min-h-[260px] flex flex-col justify-start space-y-4">
                    {error && (
                      <div
                        role="alert"
                        className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-3.5 py-2.5 text-xs flex items-start gap-2 text-rose-700"
                      >
                        {(locked || expired) && (
                          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                        )}
                        <span>{error}</span>
                      </div>
                    )}

                    <AnimatePresence mode="wait">
                      {step === 1 && (
                        <motion.div
                          key="recovery-step1"
                          initial={{ opacity: 0, x: 10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -10 }}
                          transition={{ duration: 0.15 }}
                          className="space-y-4"
                        >
                          <p className="text-xs text-[#6B7280] leading-relaxed">
                            Enter the registered email address associated with your deleted TrustVault account.
                          </p>
                          <FormInput
                            ref={firstInputRef}
                            id="recovery-email"
                            label="Registered email address"
                            type="email"
                            autoComplete="email"
                            placeholder="name@company.com"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                          />
                        </motion.div>
                      )}

                      {step === 2 && (
                        <motion.div
                          key="recovery-step2"
                          initial={{ opacity: 0, x: 10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -10 }}
                          transition={{ duration: 0.15 }}
                          className="space-y-4"
                        >
                          <p className="text-xs text-[#6B7280] leading-relaxed">
                            Enter the original password used on your deleted account before deletion.
                          </p>
                          <FormInput
                            id="recovery-original-password"
                            label="Original account password"
                            type={showPassword ? "text" : "password"}
                            autoComplete="current-password"
                            placeholder="Enter your original password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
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
                        </motion.div>
                      )}

                      {step === 3 && (
                        <motion.div
                          key="recovery-step3"
                          initial={{ opacity: 0, x: 10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -10 }}
                          transition={{ duration: 0.15 }}
                          className="space-y-4"
                        >
                          <p className="text-xs text-[#6B7280] leading-relaxed">
                            Answer both security questions previously registered on your account.
                          </p>
                          <FormInput
                            id="recovery-answer-1"
                            label={questions?.predefined_question || "Security Question 1"}
                            type="password"
                            autoComplete="off"
                            placeholder="Answer to Question 1"
                            value={answer1}
                            onChange={(e) => setAnswer1(e.target.value)}
                          />
                          <FormInput
                            id="recovery-answer-2"
                            label={questions?.custom_question || "Security Question 2"}
                            type="password"
                            autoComplete="off"
                            placeholder="Answer to Question 2"
                            value={answer2}
                            onChange={(e) => setAnswer2(e.target.value)}
                          />
                        </motion.div>
                      )}

                      {step === "3b" && (
                        <motion.div
                          key="recovery-step3b"
                          initial={{ opacity: 0, x: 10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -10 }}
                          transition={{ duration: 0.15 }}
                          className="space-y-3.5"
                        >
                          <div className="rounded-xl border border-[#B6D4EF] bg-[#F0F6FB] px-3.5 py-2.5 text-xs text-sky-900">
                            Your account does not have security questions configured. Please set up two security questions before continuing.
                          </div>

                          <FormSelect
                            id="recovery-setup-q1"
                            label="1. Select Security Question 1"
                            value={setupQ1Id}
                            onChange={(e) => setSetupQ1Id(e.target.value)}
                          >
                            {predefinedOptions.map((q) => (
                              <option key={q.id} value={q.id}>
                                {q.question}
                              </option>
                            ))}
                          </FormSelect>

                          <FormInput
                            id="recovery-setup-a1"
                            label="2. Answer 1"
                            type="password"
                            autoComplete="off"
                            placeholder="Enter Answer 1"
                            value={setupA1}
                            onChange={(e) => setSetupA1(e.target.value)}
                          />

                          <FormSelect
                            id="recovery-setup-q2"
                            label="3. Select Security Question 2"
                            value={setupQ2Choice}
                            onChange={(e) => setSetupQ2Choice(e.target.value)}
                          >
                            {secondaryOptions.map((q) => (
                              <option key={q.id} value={q.question}>
                                {q.question}
                              </option>
                            ))}
                            <option value={CUSTOM_QUESTION_VALUE}>
                              Write my own custom security question...
                            </option>
                          </FormSelect>

                          {setupQ2Choice === CUSTOM_QUESTION_VALUE && (
                            <FormInput
                              id="recovery-setup-custom-q2"
                              label="Custom Security Question 2"
                              type="text"
                              placeholder="Enter a custom question different from Question 1"
                              value={setupCustomQ2}
                              onChange={(e) => setSetupCustomQ2(e.target.value)}
                            />
                          )}

                          <FormInput
                            id="recovery-setup-a2"
                            label="4. Answer 2"
                            type="password"
                            autoComplete="off"
                            placeholder="Enter Answer 2"
                            value={setupA2}
                            onChange={(e) => setSetupA2(e.target.value)}
                          />

                          <FormInput
                            id="recovery-setup-confirm-a2"
                            label="5. Confirm Answer 2"
                            type="password"
                            autoComplete="off"
                            placeholder="Re-enter Answer 2"
                            value={setupConfirmA2}
                            onChange={(e) => setSetupConfirmA2(e.target.value)}
                          />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Footer Controls matching PasswordWorkflowModal */}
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
                      {step === 2 && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={submitting}
                          onClick={() => {
                            setError("");
                            setLocked(false);
                            setExpired(false);
                            setStep(1);
                          }}
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          Back
                        </Button>
                      )}
                      {step === 3 && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={submitting}
                          onClick={() => {
                            setError("");
                            setLocked(false);
                            setExpired(false);
                            setStep(1);
                          }}
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          Back
                        </Button>
                      )}
                      <Button
                        type="submit"
                        disabled={submitting || ((step === 2 || step === 3) && (locked || expired))}
                      >
                        {step === 1 && <Mail className="w-4 h-4" />}
                        {step === 2 && <Lock className="w-4 h-4" />}
                        {step === 3 && <ShieldCheck className="w-4 h-4" />}
                        {step === "3b" && <KeyRound className="w-4 h-4" />}
                        {submitting
                          ? step === 3
                            ? "Verifying Answers..."
                            : step === "3b"
                            ? "Saving Questions..."
                            : "Verifying..."
                          : step === 3
                          ? "Verify Answers"
                          : step === "3b"
                          ? "Save Security Questions"
                          : "Continue"}
                      </Button>
                    </div>
                  </div>
                </form>
              ) : (
                /* Step 4 / Step 4b Success Popups */
                <div className="flex flex-col flex-1">
                  <div className="px-6 py-6 min-h-[260px] flex flex-col items-center justify-center text-center space-y-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700">
                      <CheckCircle2 className="w-6 h-6" />
                    </div>
                    <h4 className="text-base font-semibold text-[#171717]">
                      {step === "4b"
                        ? "Security Questions Added Successfully"
                        : "Account Recovery Successful"}
                    </h4>
                    <p className="text-sm text-[#525252] max-w-sm leading-relaxed">
                      {step === "4b"
                        ? "Your account recovery security setup is complete. Please sign in to continue."
                        : "Your TrustVault account has been successfully restored. Your existing documents, account information, and sharing permissions have been preserved."}
                    </p>
                    <p className="text-xs text-[#737373]">
                      {step === "4b"
                        ? "Use Recover Deleted Account from the login page to complete account restoration."
                        : "Sign in with your account credentials to access your restored workspace."}
                    </p>
                  </div>
                  <div className="flex items-center justify-end border-t border-[#EBEBEB] bg-[#FAFAFA] px-6 py-4">
                    <Button type="button" onClick={handleDoneToLogin}>
                      Go to Login
                    </Button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={cancelConfirmOpen}
        title="Cancel Account Recovery?"
        message="Are you sure you want to cancel account recovery? Any verification progress will be discarded."
        confirmLabel="Discard Recovery"
        cancelLabel="Continue Recovery"
        confirmVariant="danger"
        loading={discarding}
        onCancel={() => !discarding && setCancelConfirmOpen(false)}
        onConfirm={handleConfirmDiscard}
      />
    </>
  );
}
