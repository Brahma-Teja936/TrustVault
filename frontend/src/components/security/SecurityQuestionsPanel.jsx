import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, KeyRound, Shield } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { authService } from "../../services/authService";
import { FormInput, FormSelect } from "../common/FormControls";
import { Button } from "../common/Button";
import { extractErrorMessage } from "../../utils/format";

function normalizeQuestionCheck(text) {
  return (text || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[?.! ]+$/, "");
}

export function SecurityQuestionsPanel() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();

  const [predefinedList, setPredefinedList] = useState([]);
  const [sqStatus, setSqStatus] = useState(
    user?.security_questions || {
      configured: Boolean(user?.security_questions_configured),
      migration_required: Boolean(user?.security_questions_migration_required),
      predefined_id: null,
      predefined_question: null,
      custom_question: null,
    }
  );
  const [loading, setLoading] = useState(true);

  // First-time setup state
  const [preId, setPreId] = useState("");
  const [preAns, setPreAns] = useState("");
  const [customQ, setCustomQ] = useState("");
  const [customAns, setCustomAns] = useState("");
  const [savingSetup, setSavingSetup] = useState(false);

  // Manage Security Questions state (idle | verify | edit)
  const [manageMode, setManageMode] = useState("idle");
  const [verifyPassword, setVerifyPassword] = useState("");
  const [verifyPreAns, setVerifyPreAns] = useState("");
  const [verifyCustomAns, setVerifyCustomAns] = useState("");
  const [verifyingManage, setVerifyingManage] = useState(false);

  const [editPreId, setEditPreId] = useState("");
  const [editPreAns, setEditPreAns] = useState("");
  const [editCustomQ, setEditCustomQ] = useState("");
  const [editCustomAns, setEditCustomAns] = useState("");
  const [savingUpdate, setSavingUpdate] = useState(false);

  const [formError, setFormError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [questions, status] = await Promise.all([
          authService.getPredefinedSecurityQuestions(),
          authService.getSecurityQuestionsStatus(),
        ]);
        if (!active) return;
        setPredefinedList(questions);
        if (status) setSqStatus(status);
      } catch (err) {
        if (active) setFormError(extractErrorMessage(err, "Unable to load security questions."));
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  const validateQuestionPair = (selectedId, pAns, cQuestion, cAns) => {
    if (!selectedId) return "Please select one predefined security question.";
    if (!pAns || !pAns.trim()) return "Answer to the predefined security question is required.";
    const trimmedCustom = (cQuestion || "").trim().replace(/\s+/g, " ");
    if (!trimmedCustom) return "Custom security question cannot be empty.";
    if (trimmedCustom.length < 8 || trimmedCustom.length > 200) {
      return "Custom security question must be between 8 and 200 characters.";
    }
    const selectedObj = predefinedList.find((q) => q.id === selectedId);
    const normCustom = normalizeQuestionCheck(trimmedCustom);
    if (
      (selectedObj && normCustom === normalizeQuestionCheck(selectedObj.question)) ||
      predefinedList.some((q) => normCustom === normalizeQuestionCheck(q.question))
    ) {
      return "Custom security question cannot duplicate a predefined security question.";
    }
    if (!cAns || !cAns.trim()) return "Answer to your custom security question is required.";
    return "";
  };

  const handleSetupSubmit = async (e) => {
    e.preventDefault();
    const err = validateQuestionPair(preId, preAns, customQ, customAns);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError("");
    setSavingSetup(true);
    try {
      const res = await authService.setupSecurityQuestions({
        predefined_id: preId,
        predefined_answer: preAns,
        custom_question: customQ,
        custom_answer: customAns,
      });
      setSqStatus(res.security_questions);
      setPreAns("");
      setCustomAns("");
      await refreshUser();
      toast.success("Security questions configured and stored securely.");
    } catch (e2) {
      const msg = extractErrorMessage(e2, "Failed to save security questions.");
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSavingSetup(false);
    }
  };

  const handleVerifyManageSubmit = async (e) => {
    e.preventDefault();
    if (!verifyPassword || !verifyPreAns.trim() || !verifyCustomAns.trim()) {
      setFormError("Current password and both existing security answers are required.");
      return;
    }
    setFormError("");
    setVerifyingManage(true);
    try {
      await authService.verifyManageSecurityQuestions({
        current_password: verifyPassword,
        predefined_answer: verifyPreAns,
        custom_answer: verifyCustomAns,
      });
      setEditPreId(sqStatus.predefined_id || "");
      setEditCustomQ(sqStatus.custom_question || "");
      setEditPreAns("");
      setEditCustomAns("");
      setVerifyPassword("");
      setVerifyPreAns("");
      setVerifyCustomAns("");
      setManageMode("edit");
      toast.info("Verified. You can now update your security questions.");
    } catch (err) {
      const msg = extractErrorMessage(err, "Verification failed.");
      setFormError(msg);
      toast.error(msg);
    } finally {
      setVerifyingManage(false);
    }
  };

  const handleUpdateSubmit = async (e) => {
    e.preventDefault();
    const err = validateQuestionPair(editPreId, editPreAns, editCustomQ, editCustomAns);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError("");
    setSavingUpdate(true);
    try {
      const res = await authService.updateSecurityQuestions({
        predefined_id: editPreId,
        predefined_answer: editPreAns,
        custom_question: editCustomQ,
        custom_answer: editCustomAns,
      });
      setSqStatus(res.security_questions);
      setEditPreAns("");
      setEditCustomAns("");
      setManageMode("idle");
      await refreshUser();
      toast.success("Security questions updated successfully.");
    } catch (err2) {
      const msg = extractErrorMessage(err2, "Failed to update security questions.");
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSavingUpdate(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-[#EBEBEB] bg-white p-7 shadow-2xs text-xs text-[#6B7280]">
        Loading security question configuration...
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-[#EBEBEB] bg-white p-7 shadow-2xs space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#171717]">
            {sqStatus.configured ? "Manage Security Questions" : "Security Questions"}
          </h2>
          <p className="mt-1 text-xs text-[#6B7280]">
            TrustVault requires one predefined security question and one custom question for password protection and recovery. Saved answers are never displayed.
          </p>
        </div>
        {sqStatus.configured ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 border border-emerald-200/80 shrink-0">
            <CheckCircle2 className="w-3 h-3" />
            Configured
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#FBF8E9] px-2.5 py-0.5 text-[11px] font-medium text-amber-900 border border-[#F5DF91] shrink-0">
            <Shield className="w-3 h-3" />
            Setup Required
          </span>
        )}
      </div>

      {sqStatus.migration_required && (
        <div className="rounded-xl border border-amber-200 bg-[#FBF8E9] p-3.5 flex items-start gap-2.5 text-xs text-amber-950">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>
            Your account uses an older predefined-only configuration. Please configure one predefined question and one custom question below to complete the upgrade.
          </span>
        </div>
      )}

      {formError && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-3.5 py-2.5 text-xs text-rose-700">
          {formError}
        </div>
      )}

      {/* FIRST-TIME SETUP */}
      {!sqStatus.configured && (
        <form onSubmit={handleSetupSubmit} className="space-y-5">
          <div className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#525252]">
              Predefined Security Question
            </p>
            <FormSelect
              id="setup-predefined-question"
              label="Select one question"
              value={preId}
              onChange={(e) => setPreId(e.target.value)}
            >
              <option value="">-- Choose a predefined question --</option>
              {predefinedList.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.question}
                </option>
              ))}
            </FormSelect>
            <FormInput
              id="setup-predefined-answer"
              label="Answer"
              type="password"
              autoComplete="off"
              placeholder="Enter your answer"
              value={preAns}
              onChange={(e) => setPreAns(e.target.value)}
            />
          </div>

          <div className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#525252]">
              Your Custom Security Question
            </p>
            <FormInput
              id="setup-custom-question"
              label="Write your own question"
              placeholder="e.g., What street did you grow up on as a child?"
              value={customQ}
              onChange={(e) => setCustomQ(e.target.value)}
              helperText="Minimum 8 characters. Must differ from predefined questions."
            />
            <FormInput
              id="setup-custom-answer"
              label="Answer"
              type="password"
              autoComplete="off"
              placeholder="Enter answer for your custom question"
              value={customAns}
              onChange={(e) => setCustomAns(e.target.value)}
            />
          </div>

          <Button type="submit" disabled={savingSetup}>
            {savingSetup ? "Saving..." : "Save Security Questions"}
          </Button>
        </form>
      )}

      {/* CONFIGURED -> IDLE VIEW */}
      {sqStatus.configured && manageMode === "idle" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 text-xs">
            <div className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-3.5">
              <p className="font-semibold text-[#525252] mb-1">Predefined Security Question</p>
              <p className="text-sm font-medium text-[#171717]">{sqStatus.predefined_question}</p>
              <p className="mt-1 text-[11px] text-[#737373]">Answer: •••••••• (stored securely hashed)</p>
            </div>
            <div className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-3.5">
              <p className="font-semibold text-[#525252] mb-1">Your Custom Security Question</p>
              <p className="text-sm font-medium text-[#171717]">{sqStatus.custom_question}</p>
              <p className="mt-1 text-[11px] text-[#737373]">Answer: •••••••• (stored securely hashed)</p>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setFormError("");
              setManageMode("verify");
            }}
          >
            <KeyRound className="w-4 h-4" />
            Change Security Questions
          </Button>
        </div>
      )}

      {/* MANAGE STEP 1 -> VERIFY CURRENT PASSWORD + EXISTING ANSWERS */}
      {sqStatus.configured && manageMode === "verify" && (
        <form onSubmit={handleVerifyManageSubmit} className="space-y-4 border-t border-[#EBEBEB] pt-4">
          <p className="text-xs font-medium text-[#171717]">
            Verify your identity before changing your security questions:
          </p>
          <FormInput
            id="manage-verify-password"
            label="Current account password"
            type="password"
            autoComplete="current-password"
            value={verifyPassword}
            onChange={(e) => setVerifyPassword(e.target.value)}
          />
          <FormInput
            id="manage-verify-pre-ans"
            label={`Predefined question: ${sqStatus.predefined_question}`}
            type="password"
            autoComplete="off"
            placeholder="Enter existing answer"
            value={verifyPreAns}
            onChange={(e) => setVerifyPreAns(e.target.value)}
          />
          <FormInput
            id="manage-verify-custom-ans"
            label={`Custom question: ${sqStatus.custom_question}`}
            type="password"
            autoComplete="off"
            placeholder="Enter existing answer"
            value={verifyCustomAns}
            onChange={(e) => setVerifyCustomAns(e.target.value)}
          />
          <div className="flex gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setManageMode("idle");
                setFormError("");
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={verifyingManage}>
              {verifyingManage ? "Verifying..." : "Verify & Continue"}
            </Button>
          </div>
        </form>
      )}

      {/* MANAGE STEP 2 -> EDIT PREDEFINED / CUSTOM / BOTH (BOTH ANSWERS REQUIRED) */}
      {sqStatus.configured && manageMode === "edit" && (
        <form onSubmit={handleUpdateSubmit} className="space-y-5 border-t border-[#EBEBEB] pt-4">
          <p className="text-xs text-[#525252]">
            Update either or both questions below. You must re-enter answers for both questions to save changes.
          </p>

          <div className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#525252]">
              Predefined Security Question
            </p>
            <FormSelect
              id="edit-predefined-question"
              label="Select one question"
              value={editPreId}
              onChange={(e) => setEditPreId(e.target.value)}
            >
              <option value="">-- Choose a predefined question --</option>
              {predefinedList.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.question}
                </option>
              ))}
            </FormSelect>
            <FormInput
              id="edit-predefined-answer"
              label="New answer (required)"
              type="password"
              autoComplete="off"
              placeholder="Enter new answer"
              value={editPreAns}
              onChange={(e) => setEditPreAns(e.target.value)}
            />
          </div>

          <div className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#525252]">
              Your Custom Security Question
            </p>
            <FormInput
              id="edit-custom-question"
              label="Custom question"
              value={editCustomQ}
              onChange={(e) => setEditCustomQ(e.target.value)}
            />
            <FormInput
              id="edit-custom-answer"
              label="New answer (required)"
              type="password"
              autoComplete="off"
              placeholder="Enter new answer"
              value={editCustomAns}
              onChange={(e) => setEditCustomAns(e.target.value)}
            />
          </div>

          <div className="flex gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setManageMode("idle");
                setFormError("");
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={savingUpdate}>
              {savingUpdate ? "Updating..." : "Save Updated Questions"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
