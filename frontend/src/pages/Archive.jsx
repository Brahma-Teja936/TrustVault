import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Archive as ArchiveIcon,
  ArchiveRestore,
  Download,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { archiveService } from "../services/archiveService";
import { useToast } from "../context/ToastContext";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/common/Button";
import { Modal } from "../components/common/Modal";
import { SearchFilterBar } from "../components/common/SearchFilterBar";
import { EmptyState } from "../components/common/EmptyState";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { LockedBadge } from "../components/common/Badges";
import {
  classifyDocumentAccessError,
  DocumentPasswordPromptModal,
} from "../components/documents/DocumentLockModals";
import { extractErrorMessage, formatBytes, formatDateTime } from "../utils/format";

export function ArchivePage() {
  const toast = useToast();

  // Strictly kept in React JS memory only (never persisted in browser storage)
  const grantTokenRef = useRef(null);
  const abortControllerRef = useRef(null);
  const previewUrlRef = useRef("");

  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [documents, setDocuments] = useState([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [docsError, setDocsError] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [restoringId, setRestoringId] = useState("");

  // Setup / Unlock form state
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Forgot / Reset Archive password modal state
  const [resetOpen, setResetOpen] = useState(false);
  const [accountPassword, setAccountPassword] = useState("");
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [resetConfirmPassword, setResetConfirmPassword] = useState("");
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState("");

  // Per-document preview & password prompt state
  const [previewDoc, setPreviewDoc] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewText, setPreviewText] = useState("");
  const [pwPromptDoc, setPwPromptDoc] = useState(null);
  const [pwPromptAction, setPwPromptAction] = useState("view");
  const [pwPromptError, setPwPromptError] = useState("");
  const [pwPromptLoading, setPwPromptLoading] = useState(false);

  const revokePreview = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = "";
    }
    setPreviewUrl("");
    setPreviewText("");
    setPreviewDoc(null);
  }, []);

  const clearUnlockedMemory = useCallback(() => {
    revokePreview();
    setUnlocked(false);
    setDocuments([]);
    setLoadingDocs(false);
    setDocsError("");
    setPassword("");
    setConfirmPassword("");
    setPwPromptDoc(null);
    setPwPromptError("");
  }, [revokePreview]);

  const lockArchiveNow = useCallback(
    (reason = "navigation", keepalive = true) => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      const token = grantTokenRef.current;
      grantTokenRef.current = null;
      clearUnlockedMemory();
      if (token) {
        archiveService.lock(token, reason, { keepalive }).catch(() => {});
      }
    },
    [clearUnlockedMemory]
  );

  // Initial check: always requires fresh Archive verification on entering /archive
  useEffect(() => {
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setLoading(true);
    setError("");
    grantTokenRef.current = null;
    clearUnlockedMemory();

    archiveService
      .getStatus(null, controller.signal)
      .then((status) => {
        if (!controller.signal.aborted) {
          setConfigured(Boolean(status?.configured ?? status?.archive_password_configured));
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && err?.name !== "CanceledError" && err?.name !== "AbortError") {
          setError(extractErrorMessage(err, "Unable to load Archive status."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    const handlePageLeave = () => {
      lockArchiveNow("page_leave", true);
    };
    const handlePopState = () => {
      lockArchiveNow("history_navigation", true);
    };

    window.addEventListener("pagehide", handlePageLeave);
    window.addEventListener("beforeunload", handlePageLeave);
    window.addEventListener("popstate", handlePopState);

    return () => {
      window.removeEventListener("pagehide", handlePageLeave);
      window.removeEventListener("beforeunload", handlePageLeave);
      window.removeEventListener("popstate", handlePopState);
      lockArchiveNow("navigation", true);
    };
  }, [clearUnlockedMemory, lockArchiveNow]);

  const fetchArchiveDocs = useCallback(async (grantToken) => {
    if (!grantToken) return false;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setLoadingDocs(true);
    setDocsError("");
    try {
      const list = await archiveService.listDocuments(grantToken, controller.signal);
      if (!controller.signal.aborted) {
        setDocuments(list);
      }
      return true;
    } catch (err) {
      if (controller.signal.aborted || err?.name === "CanceledError" || err?.name === "AbortError") {
        return false;
      }
      if (err?.response?.status === 403 || err?.response?.status === 401) {
        grantTokenRef.current = null;
        clearUnlockedMemory();
        setError(extractErrorMessage(err, "Archive is locked. Please verify your Archive password."));
      } else {
        setDocsError(extractErrorMessage(err, "Unable to load archived documents."));
      }
      return false;
    } finally {
      if (!controller.signal.aborted) {
        setLoadingDocs(false);
      }
    }
  }, [clearUnlockedMemory]);

  const handleSetupPassword = async (e) => {
    e.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    let setupGrant = null;
    try {
      const res = await archiveService.setupPassword({ password, confirmPassword });
      setupGrant = res?.grant_token || res?.archive_grant;
      if (!setupGrant) throw new Error("Archive unlock token missing.");
      grantTokenRef.current = setupGrant;
      setConfigured(true);
      setUnlocked(true);
      setPassword("");
      setConfirmPassword("");
      toast.success("Archive password configured and unlocked.");
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to configure Archive password."));
    } finally {
      setSubmitting(false);
    }
    if (setupGrant) {
      await fetchArchiveDocs(setupGrant);
    }
  };

  const handleUnlock = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    let unlockGrant = null;
    try {
      const res = await archiveService.unlock({ password });
      unlockGrant = res?.grant_token || res?.archive_grant;
      if (!unlockGrant) throw new Error("Archive unlock token missing.");
      grantTokenRef.current = unlockGrant;
      setUnlocked(true);
      setPassword("");
    } catch (err) {
      grantTokenRef.current = null;
      setUnlocked(false);
      setError(extractErrorMessage(err, "Incorrect Archive password."));
    } finally {
      setSubmitting(false);
    }
    if (unlockGrant) {
      await fetchArchiveDocs(unlockGrant);
    }
  };

  const handleResetArchivePassword = async (e) => {
    e.preventDefault();
    setResetError("");
    if (resetNewPassword !== resetConfirmPassword) {
      setResetError("New passwords do not match.");
      return;
    }
    setResetSubmitting(true);
    try {
      await archiveService.resetPassword({
        accountPassword,
        newPassword: resetNewPassword,
        confirmPassword: resetConfirmPassword,
      });
      toast.success("Archive password reset. Please enter your new Archive password.");
      setResetOpen(false);
      setAccountPassword("");
      setResetNewPassword("");
      setResetConfirmPassword("");
      lockArchiveNow("password_reset", false);
    } catch (err) {
      setResetError(extractErrorMessage(err, "Failed to reset Archive password."));
    } finally {
      setResetSubmitting(false);
    }
  };

  const openDocumentAction = async (doc, action, suppliedDocPassword = null) => {
    const grant = grantTokenRef.current;
    if (!grant) {
      lockArchiveNow("grant_missing", false);
      return;
    }

    if (doc.is_locked && !suppliedDocPassword) {
      setPwPromptDoc(doc);
      setPwPromptAction(action);
      setPwPromptError("");
      return;
    }

    if (suppliedDocPassword) setPwPromptLoading(true);
    setPwPromptError("");
    try {
      if (action === "download") {
        const blob = await archiveService.downloadBlob(doc.id, grant, suppliedDocPassword);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = doc.original_filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toast.success(`Downloaded ${doc.original_filename}`);
      } else {
        const blob = await archiveService.viewBlob(doc.id, grant, suppliedDocPassword);
        revokePreview();
        setPreviewDoc(doc);
        if ((doc.mime_type || "").startsWith("text/")) {
          const text = await blob.text();
          setPreviewText(text);
        } else {
          const url = URL.createObjectURL(blob);
          previewUrlRef.current = url;
          setPreviewUrl(url);
        }
      }
      setPwPromptDoc(null);
    } catch (err) {
      const status = err?.response?.status;
      if (err?.response?.data?.archive_locked === true || status === 401) {
        lockArchiveNow("grant_expired", false);
        toast.error("Archive session locked. Re-enter your Archive password.");
      } else {
        const classified = classifyDocumentAccessError(err, doc.is_locked);
        if (classified.kind === "password_required") {
          setDocuments((prev) => prev.map((d) => (d.id === doc.id ? { ...d, is_locked: true } : d)));
          setPwPromptDoc({ ...doc, is_locked: true });
          setPwPromptAction(action);
          setPwPromptError("");
        } else if (classified.kind === "password_error") {
          setPwPromptDoc(doc);
          setPwPromptAction(action);
          setPwPromptError(classified.message);
        } else {
          setPwPromptDoc(null);
          toast.error(classified.message);
        }
      }
    } finally {
      setPwPromptLoading(false);
    }
  };

  const handleRestore = async (doc) => {
    const grant = grantTokenRef.current;
    if (!grant) {
      lockArchiveNow("grant_missing", false);
      return;
    }
    setRestoringId(doc.id);
    try {
      await archiveService.restoreDocument(doc.id, grant);
      toast.success(
        `"${doc.original_filename}" restored to My Documents as Private${
          doc.is_locked ? " (document password lock retained)" : ""
        }.`
      );
      await fetchArchiveDocs(grant);
    } catch (err) {
      if (err?.response?.status === 403) {
        lockArchiveNow("grant_expired", false);
      }
      toast.error(extractErrorMessage(err, "Could not restore document."));
    } finally {
      setRestoringId("");
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter((d) =>
      `${d.original_filename} ${d.file_extension}`.toLowerCase().includes(q)
    );
  }, [documents, search]);

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Archive"
        description="Isolated owner-only storage protected by your Archive password. Automatically locks whenever you leave this page."
        actions={
          unlocked ? (
            <Button
              variant="outline"
              onClick={() => {
                lockArchiveNow("manual_lock", false);
                toast.info("Archive locked.");
              }}
            >
              <Lock className="w-4 h-4" />
              Lock Archive Now
            </Button>
          ) : (
            <Link to="/documents">
              <Button variant="outline">Back to My Documents</Button>
            </Link>
          )
        }
      />

      {!unlocked ? (
        <div className="mx-auto max-w-md rounded-2xl border border-[#EBEBEB] bg-white p-6 sm:p-8 shadow-2xs space-y-5">
          <div className="flex flex-col items-center text-center gap-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#171717] text-white">
              <Lock className="w-5 h-5" />
            </div>
            <h2 className="text-lg font-semibold text-[#171717]">
              {configured ? "Enter Archive Password" : "Set Your Archive Password"}
            </h2>
            <p className="text-xs text-[#6B7280] leading-relaxed">
              {configured
                ? "Archive requires verification every time you enter. Access automatically locks when you navigate away or refresh."
                : "Create an independent Archive password (separate from your login password) to protect archived documents."}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-[#FFF2F0] px-3.5 py-2.5 text-xs text-rose-700"
            >
              {error}
            </div>
          )}

          <form
            onSubmit={configured ? handleUnlock : handleSetupPassword}
            className="space-y-4"
          >
            <div>
              <label
                htmlFor="archive-password-input"
                className="block text-xs font-medium text-[#374151] mb-1.5"
              >
                {configured ? "Archive Password" : "New Archive Password"}
              </label>
              <div className="relative">
                <input
                  id="archive-password-input"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={configured ? "Enter Archive password" : "Min 8 chars, upper, lower, number, symbol"}
                  autoComplete="off"
                  required
                  className="w-full rounded-lg border border-[#D4D4D8] bg-white px-3.5 py-2 pr-10 text-sm text-[#171717] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#171717] p-1 cursor-pointer"
                  aria-label={showPassword ? "Hide Archive password" : "Show Archive password"}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {!configured && (
              <div>
                <label
                  htmlFor="archive-confirm-password-input"
                  className="block text-xs font-medium text-[#374151] mb-1.5"
                >
                  Confirm Archive Password
                </label>
                <input
                  id="archive-confirm-password-input"
                  type={showPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter Archive password"
                  autoComplete="new-password"
                  required
                  className="w-full rounded-lg border border-[#D4D4D8] bg-white px-3.5 py-2 text-sm text-[#171717] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
            )}

            <Button
              type="submit"
              className="w-full"
              disabled={submitting || !password || (!configured && !confirmPassword)}
            >
              {submitting
                ? "Verifying..."
                : configured
                  ? "Unlock Archive"
                  : "Set Archive Password & Enter"}
            </Button>
          </form>

          {configured && (
            <div className="pt-2 border-t border-[#F0F0F0] text-center">
              <button
                type="button"
                onClick={() => {
                  setResetError("");
                  setResetOpen(true);
                }}
                className="text-xs font-medium text-[#2563EB] hover:underline cursor-pointer"
              >
                Forgot Archive password? Reset using account password
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-start gap-2.5 rounded-2xl border border-[#B6D4EF]/70 bg-[#F0F6FB] px-4 py-3 text-xs text-[#171717]">
            <ShieldCheck className="w-4 h-4 text-sky-800 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Archive is <strong>strictly owner-only</strong> (shared links are disabled while archived). Navigating to any other section automatically locks Archive. Restoring a document returns it to{" "}
              <strong>My Documents as Private</strong> and retains any individual document password lock.
            </p>
          </div>

          <SearchFilterBar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search archived documents by filename..."
          />

          {docsError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-sm text-rose-700 flex items-center justify-between gap-3"
            >
              <span>{docsError}</span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchArchiveDocs(grantTokenRef.current)}
                disabled={loadingDocs}
              >
                Retry
              </Button>
            </div>
          )}

          {loadingDocs ? (
            <LoadingSkeleton rows={4} />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={ArchiveIcon}
              title={documents.length === 0 ? "Your Archive is empty" : "No matching archived documents"}
              description={
                documents.length === 0
                  ? "Archive private documents from My Documents to store them inside this password-protected vault."
                  : "Try clearing your search filter."
              }
              action={
                documents.length === 0 && (
                  <Link to="/documents">
                    <Button variant="outline">Browse My Documents</Button>
                  </Link>
                )
              }
            />
          ) : (
            <div className="rounded-2xl border border-[#EBEBEB] bg-white overflow-hidden shadow-2xs">
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#EBEBEB] bg-[#FAFAFA] text-xs font-medium text-[#6B7280]">
                    <tr>
                      <th className="px-5 py-3">Document Name</th>
                      <th className="px-5 py-3">Size</th>
                      <th className="px-5 py-3">Protection</th>
                      <th className="px-5 py-3">Archived On</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F0F0]">
                    {filtered.map((doc) => (
                      <tr key={doc.id} className="hover:bg-[#FAFAFA]/70 transition-colors">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F5F5F5] text-[#171717] shrink-0">
                              <FileText className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-[#171717] break-words">
                                {doc.original_filename}
                              </p>
                              <p className="text-[11px] text-[#737373] uppercase">
                                {doc.file_extension?.replace(".", "")}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-xs text-[#525252] whitespace-nowrap">
                          {formatBytes(doc.file_size)}
                        </td>
                        <td className="px-5 py-3.5">
                          {doc.is_locked ? (
                            <LockedBadge isLocked />
                          ) : (
                            <span className="text-xs text-[#737373]">Archive-Protected</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-xs text-[#525252] whitespace-nowrap">
                          {formatDateTime(doc.archived_at)}
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openDocumentAction(doc, "view")}
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openDocumentAction(doc, "download")}
                            >
                              <Download className="w-3.5 h-3.5" />
                              Download
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={restoringId === doc.id}
                              onClick={() => handleRestore(doc)}
                            >
                              <ArchiveRestore className="w-3.5 h-3.5" />
                              {restoringId === doc.id ? "Restoring..." : "Restore"}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-[#EBEBEB]">
                {filtered.map((doc) => (
                  <div key={doc.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-sm text-[#171717] break-words">
                          {doc.original_filename}
                        </p>
                        <p className="text-xs text-[#6B7280] mt-0.5">
                          {doc.file_extension?.replace(".", "").toUpperCase()} · {formatBytes(doc.file_size)} · Archived {formatDateTime(doc.archived_at)}
                        </p>
                      </div>
                      <LockedBadge isLocked={doc.is_locked} />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" size="sm" onClick={() => openDocumentAction(doc, "view")}>
                        <Eye className="w-3.5 h-3.5" />
                        View
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => openDocumentAction(doc, "download")}>
                        <Download className="w-3.5 h-3.5" />
                        Download
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={restoringId === doc.id}
                        onClick={() => handleRestore(doc)}
                      >
                        <ArchiveRestore className="w-3.5 h-3.5" />
                        {restoringId === doc.id ? "Restoring..." : "Restore"}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Reset Archive Password Modal */}
      <Modal
        open={resetOpen}
        onClose={() => !resetSubmitting && setResetOpen(false)}
        title="Reset Archive Password"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleResetArchivePassword} className="space-y-4">
          <p className="text-xs text-[#525252]">
            Verify your TrustVault account login password to set a new Archive password.
          </p>
          {resetError && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-[#FFF2F0] px-3.5 py-2.5 text-xs text-rose-700">
              {resetError}
            </div>
          )}
          <div>
            <label htmlFor="reset-archive-acct-pw" className="block text-xs font-medium text-[#374151] mb-1.5">
              TrustVault Account Password
            </label>
            <input
              id="reset-archive-acct-pw"
              type="password"
              value={accountPassword}
              onChange={(e) => setAccountPassword(e.target.value)}
              required
              className="w-full rounded-lg border border-[#D4D4D8] bg-white px-3.5 py-2 text-sm text-[#171717]"
            />
          </div>
          <div>
            <label htmlFor="reset-archive-new-pw" className="block text-xs font-medium text-[#374151] mb-1.5">
              New Archive Password
            </label>
            <input
              id="reset-archive-new-pw"
              type="password"
              value={resetNewPassword}
              onChange={(e) => setResetNewPassword(e.target.value)}
              placeholder="Min 8 chars, upper, lower, number, symbol"
              required
              className="w-full rounded-lg border border-[#D4D4D8] bg-white px-3.5 py-2 text-sm text-[#171717]"
            />
          </div>
          <div>
            <label htmlFor="reset-archive-confirm-pw" className="block text-xs font-medium text-[#374151] mb-1.5">
              Confirm New Archive Password
            </label>
            <input
              id="reset-archive-confirm-pw"
              type="password"
              value={resetConfirmPassword}
              onChange={(e) => setResetConfirmPassword(e.target.value)}
              required
              className="w-full rounded-lg border border-[#D4D4D8] bg-white px-3.5 py-2 text-sm text-[#171717]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setResetOpen(false)} disabled={resetSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={resetSubmitting}>
              <KeyRound className="w-3.5 h-3.5" />
              {resetSubmitting ? "Resetting..." : "Reset Archive Password"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Archived Locked Document Password Prompt */}
      <DocumentPasswordPromptModal
        open={Boolean(pwPromptDoc)}
        document={pwPromptDoc}
        actionLabel={pwPromptAction}
        submitting={pwPromptLoading}
        error={pwPromptError}
        onSubmit={(pw) => pwPromptDoc && openDocumentAction(pwPromptDoc, pwPromptAction, pw)}
        onClose={() => {
          setPwPromptDoc(null);
          setPwPromptError("");
        }}
      />

      {/* In-Archive Secure Preview Modal */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={revokePreview}
        title={previewDoc ? `Preview — ${previewDoc.original_filename}` : "Preview"}
        maxWidthClass="max-w-4xl"
      >
        {previewText ? (
          <pre className="max-h-[65vh] overflow-auto rounded-xl bg-[#171717] p-4 text-xs text-neutral-100 whitespace-pre-wrap">
            {previewText}
          </pre>
        ) : previewUrl && previewDoc?.mime_type?.startsWith("image/") ? (
          <img
            src={previewUrl}
            alt={previewDoc.original_filename}
            className="mx-auto max-h-[65vh] rounded-lg object-contain"
          />
        ) : previewUrl && previewDoc?.mime_type === "application/pdf" ? (
          <iframe
            src={previewUrl}
            title={previewDoc.original_filename}
            className="h-[65vh] w-full rounded-lg border border-[#EBEBEB]"
          />
        ) : (
          <p className="text-sm text-[#525252]">
            Preview is not available for this file type. Use Download to save it locally.
          </p>
        )}
      </Modal>
    </div>
  );
}
