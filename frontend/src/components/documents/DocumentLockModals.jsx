import { useEffect, useState } from "react";
import { AlertTriangle, Eye, EyeOff, KeyRound, Lock, Unlock } from "lucide-react";
import { Modal } from "../common/Modal";
import { Button } from "../common/Button";
import { documentService } from "../../services/documentService";
import { useToast } from "../../context/ToastContext";
import { extractErrorMessage } from "../../utils/format";

/**
 * Distinguish locked-document challenges (423), password failures (403/429),
 * and non-password authorization/lifecycle denials (403 download denied, 404 revoked/deleted)
 * or transport errors (!err.response).
 */
export function classifyDocumentAccessError(err, isLockedFlag = false) {
  const status = err?.response?.status;
  const code = err?.response?.data?.code;
  const apiError = String(err?.response?.data?.error || "");

  if (status === 423 || code === "DOCUMENT_PASSWORD_REQUIRED") {
    return { kind: "password_required", message: "" };
  }
  if (
    code === "INCORRECT_DOCUMENT_PASSWORD" ||
    code === "DOCUMENT_PASSWORD_LOCKED_OUT" ||
    status === 429 ||
    (status === 403 && isLockedFlag && /password/i.test(apiError))
  ) {
    return {
      kind: "password_error",
      message: extractErrorMessage(err, "Incorrect document password."),
    };
  }
  return {
    kind: "access_error",
    message: extractErrorMessage(err, "Access denied or document unavailable."),
  };
}

function PasswordInput({ id, label, value, onChange, placeholder, autoComplete = "off" }) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-[#374151] mb-1.5">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={visible ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          required
          className="w-full rounded-lg border border-[#D4D4D8] bg-white px-3.5 py-2 pr-10 text-sm text-[#171717] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#171717] p-1 cursor-pointer"
          aria-label={visible ? "Hide password" : "Show password"}
        >
          {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}

export function DocumentPasswordPromptModal({
  open,
  document: doc,
  actionLabel = "access",
  submitting = false,
  error = "",
  onSubmit,
  onClose,
}) {
  const [password, setPassword] = useState("");

  useEffect(() => {
    setPassword("");
  }, [open, doc?.id]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!password) return;
    onSubmit?.(password);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Password-Protected Document"
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-3 flex items-start gap-2.5 text-xs text-amber-900">
          <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <p>
            <span className="font-semibold">{doc?.original_filename || "This document"}</span> is
            protected by an individual document password. Enter it to {actionLabel} the file.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-[#FFF2F0] px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <PasswordInput
          id="doc-unlock-prompt-password"
          label="Document Password"
          value={password}
          onChange={setPassword}
          placeholder="Enter document password"
          autoComplete="current-password"
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting || !password}>
            {submitting ? "Verifying..." : "Verify & Continue"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ManageDocumentLockModal({ open, document: doc, onClose, onUpdated }) {
  const toast = useToast();
  const isLocked = Boolean(doc?.is_locked);
  const [mode, setMode] = useState("unlock"); // "unlock" | "change" | "reset"
  const [currentPassword, setCurrentPassword] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setMode("unlock");
    setCurrentPassword("");
    setAccountPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setError("");
  }, [open, doc?.id, isLocked]);

  if (!doc) return null;

  const handleLock = async (e) => {
    e.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const updated = await documentService.lock(doc.id, {
        password: newPassword,
        confirmPassword,
      });
      toast.success(`"${doc.original_filename}" is now locked.`);
      onUpdated?.(updated);
      onClose?.();
    } catch (err) {
      setError(extractErrorMessage(err, "Could not lock document."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlock = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const updated = await documentService.unlock(doc.id, { currentPassword });
      toast.success(`Password protection removed from "${doc.original_filename}".`);
      onUpdated?.(updated);
      onClose?.();
    } catch (err) {
      setError(extractErrorMessage(err, "Incorrect document password."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const updated = await documentService.changePassword(doc.id, {
        currentPassword,
        newPassword,
        confirmPassword,
      });
      toast.success("Document password updated.");
      onUpdated?.(updated);
      onClose?.();
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to update document password."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const updated = await documentService.resetPassword(doc.id, {
        accountPassword,
        newPassword,
        confirmPassword,
      });
      toast.success("Document password reset successfully.");
      onUpdated?.(updated);
      onClose?.();
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to reset document password."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isLocked ? "Manage Document Lock" : "Lock Document with Password"}
      maxWidthClass="max-w-md"
    >
      {!isLocked ? (
        <form onSubmit={handleLock} className="space-y-4">
          <div className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] px-3.5 py-3 text-xs text-[#525252]">
            Require this password every time <span className="font-semibold text-[#171717]">{doc.original_filename}</span> is opened or downloaded (even if shared).
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-[#FFF2F0] px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}

          <PasswordInput
            id="lock-doc-password"
            label="Document Password"
            value={newPassword}
            onChange={setNewPassword}
            placeholder="Min 8 chars, upper, lower, number, symbol"
            autoComplete="new-password"
          />
          <PasswordInput
            id="lock-doc-confirm"
            label="Confirm Document Password"
            value={confirmPassword}
            onChange={setConfirmPassword}
            placeholder="Re-enter document password"
            autoComplete="new-password"
          />

          <p className="text-[11px] text-[#737373]">
            Use at least 8 characters including uppercase, lowercase, number, and special character.
          </p>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !newPassword || !confirmPassword}>
              <Lock className="w-3.5 h-3.5" />
              {submitting ? "Locking..." : "Lock Document"}
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#F5F5F5] p-1 text-xs font-medium">
            {[
              { id: "unlock", label: "Unlock" },
              { id: "change", label: "Change" },
              { id: "reset", label: "Reset" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id);
                  setError("");
                }}
                className={`rounded-lg py-1.5 transition-colors cursor-pointer ${
                  mode === tab.id
                    ? "bg-white text-[#171717] shadow-2xs"
                    : "text-[#6B7280] hover:text-[#171717]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-[#FFF2F0] px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}

          {mode === "unlock" && (
            <form onSubmit={handleUnlock} className="space-y-4">
              <p className="text-xs text-[#525252]">
                Verify the current document password to remove password protection from{" "}
                <span className="font-semibold text-[#171717]">{doc.original_filename}</span>.
              </p>
              <PasswordInput
                id="unlock-current-pw"
                label="Current Document Password"
                value={currentPassword}
                onChange={setCurrentPassword}
                placeholder="Enter current document password"
              />
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" onClick={onClose} disabled={submitting}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting || !currentPassword}>
                  <Unlock className="w-3.5 h-3.5" />
                  {submitting ? "Unlocking..." : "Remove Lock"}
                </Button>
              </div>
            </form>
          )}

          {mode === "change" && (
            <form onSubmit={handleChangePassword} className="space-y-3.5">
              <PasswordInput
                id="change-current-pw"
                label="Current Document Password"
                value={currentPassword}
                onChange={setCurrentPassword}
                placeholder="Enter current document password"
              />
              <PasswordInput
                id="change-new-pw"
                label="New Document Password"
                value={newPassword}
                onChange={setNewPassword}
                placeholder="Min 8 chars, upper, lower, number, symbol"
                autoComplete="new-password"
              />
              <PasswordInput
                id="change-confirm-pw"
                label="Confirm New Password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                placeholder="Re-enter new password"
                autoComplete="new-password"
              />
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" onClick={onClose} disabled={submitting}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={submitting || !currentPassword || !newPassword || !confirmPassword}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {submitting ? "Updating..." : "Update Password"}
                </Button>
              </div>
            </form>
          )}

          {mode === "reset" && (
            <form onSubmit={handleResetPassword} className="space-y-3.5">
              <p className="text-xs text-[#525252]">
                Forgot this document&apos;s password? Verify with your TrustVault account password to set a new document password.
              </p>
              <PasswordInput
                id="reset-account-pw"
                label="TrustVault Account Password"
                value={accountPassword}
                onChange={setAccountPassword}
                placeholder="Enter your account login password"
                autoComplete="current-password"
              />
              <PasswordInput
                id="reset-new-doc-pw"
                label="New Document Password"
                value={newPassword}
                onChange={setNewPassword}
                placeholder="Min 8 chars, upper, lower, number, symbol"
                autoComplete="new-password"
              />
              <PasswordInput
                id="reset-confirm-doc-pw"
                label="Confirm New Password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                placeholder="Re-enter new password"
                autoComplete="new-password"
              />
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" onClick={onClose} disabled={submitting}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={submitting || !accountPassword || !newPassword || !confirmPassword}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {submitting ? "Resetting..." : "Reset Document Password"}
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}
