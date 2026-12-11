import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Plus, Search, Share2, Users, X } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { sharingService } from "../../services/sharingService";
import { Button } from "../common/Button";
import { PermissionBadge } from "../common/Badges";
import { extractErrorMessage } from "../../utils/format";

export function MultiUserSharePanel({ document, onShared, onCancel, compact = false }) {
  const { user } = useAuth();
  const toast = useToast();

  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState([]); // [{ id, name, email, permission }]
  const [commonPermission, setCommonPermission] = useState("VIEW");
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failedItems, setFailedItems] = useState([]);
  const [inlineError, setInlineError] = useState("");

  const ownerEmail = (user?.email || "").toLowerCase();

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }
    let active = true;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const users = trimmed.length >= 3 ? await sharingService.searchUsers(trimmed) : [];
        if (!active) return;
        const selectedEmails = new Set(selected.map((s) => s.email.toLowerCase()));
        setSuggestions(
          users.filter((u) => {
            const em = (u.email || "").toLowerCase();
            return em !== ownerEmail && !selectedEmails.has(em);
          })
        );
      } catch {
        if (active) setSuggestions([]);
      } finally {
        if (active) setSearching(false);
      }
    }, 180);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, selected, ownerEmail]);

  const addRecipient = (candidate) => {
    const cleanEmail = (candidate.email || "").trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setInlineError("Please select a colleague or enter a valid email address.");
      return;
    }
    if (cleanEmail === ownerEmail) {
      setInlineError("You cannot share a document with yourself.");
      return;
    }
    if (selected.some((s) => s.email.toLowerCase() === cleanEmail)) {
      setInlineError(`${cleanEmail} is already selected.`);
      return;
    }
    setInlineError("");
    setFailedItems([]);
    setSelected((prev) => [
      ...prev,
      {
        id: candidate.id || cleanEmail,
        name: candidate.name || candidate.full_name || cleanEmail.split("@")[0],
        email: cleanEmail,
        permission: commonPermission,
      },
    ]);
    setQuery("");
    setSuggestions([]);
  };

  const removeRecipient = (email) => {
    setSelected((prev) => prev.filter((s) => s.email !== email));
  };

  const updateRecipientPermission = (email, permission) => {
    setSelected((prev) =>
      prev.map((s) => (s.email === email ? { ...s, permission } : s))
    );
  };

  const applyCommonPermission = (perm) => {
    setCommonPermission(perm);
    setSelected((prev) => prev.map((s) => ({ ...s, permission: perm })));
  };

  const handleConfirmSubmit = async () => {
    if (!document?.id || selected.length === 0 || submitting) return;
    setSubmitting(true);
    setInlineError("");
    setFailedItems([]);
    try {
      const result = await sharingService.bulkShare(
        document.id,
        selected.map((s) => ({ email: s.email, permission: s.permission })),
        commonPermission
      );

      const granted = result?.granted || [];
      const failed = result?.failed || [];
      if (granted.length > 0) {
        toast.success(`Granted access to ${granted.length} colleague(s).`);
      }
      if (failed.length > 0) {
        setFailedItems(failed);
        toast.error(`${failed.length} recipient(s) could not be granted access.`);
      }
      const failedEmails = new Set(failed.map((f) => (f.email || "").toLowerCase()));
      setSelected((prev) => prev.filter((s) => failedEmails.has(s.email.toLowerCase())));
      setConfirming(false);
      onShared?.(result);
    } catch (err) {
      const respFailed = err?.response?.data?.failed || [];
      if (respFailed.length > 0) setFailedItems(respFailed);
      const msg = extractErrorMessage(err, "Failed to share document.");
      setInlineError(msg);
      toast.error(msg);
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  };

  if (confirming) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-[#B6D4EF] bg-[#F0F6FB] p-4 space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-sky-900">
            Confirm Sharing Operation
          </p>
          <p className="text-sm font-semibold text-[#171717] break-words">
            Document: {document?.original_filename}
          </p>
          <p className="text-xs text-[#525252]">
            {selected.length} colleague(s) will receive independent permission records immediately.
          </p>
        </div>

        <ul className="max-h-56 overflow-y-auto divide-y divide-[#F0F0F0] rounded-xl border border-[#EBEBEB] bg-white">
          {selected.map((item) => (
            <li key={item.email} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-[#171717] truncate">{item.name}</p>
                <p className="text-xs text-[#6B7280] truncate">{item.email}</p>
              </div>
              <PermissionBadge permission={item.permission} />
            </li>
          ))}
        </ul>

        <div className="flex justify-end gap-2.5 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setConfirming(false)}
            disabled={submitting}
          >
            Back to Edit
          </Button>
          <Button
            type="button"
            onClick={handleConfirmSubmit}
            disabled={submitting}
            className="gap-1.5"
          >
            <CheckCircle2 className="w-4 h-4" />
            {submitting ? "Sharing..." : `Confirm & Share (${selected.length})`}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={compact ? "space-y-4" : "space-y-5"}>
      {inlineError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-3.5 py-2.5 text-xs text-rose-700"
        >
          {inlineError}
        </div>
      )}

      {failedItems.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-[#FBF8E9] p-3.5 text-xs text-amber-950 space-y-1.5">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>Some recipients could not be granted access:</span>
          </div>
          <ul className="list-disc pl-5 space-y-0.5">
            {failedItems.map((f, idx) => (
              <li key={`${f.email}-${idx}`}>
                <strong>{f.email || "(invalid)"}</strong>: {f.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Searchable Multi-User Input */}
      <div>
        <label htmlFor="multi-share-search" className="block text-[13px] font-medium text-[#171717] mb-1.5">
          Search and select registered colleagues
        </label>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              id="multi-share-search"
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setInlineError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (suggestions.length > 0) {
                    addRecipient(suggestions[0]);
                  } else if (query.includes("@")) {
                    addRecipient({ email: query });
                  }
                }
              }}
              placeholder="Search by colleague email (min 3 chars)..."
              className="w-full rounded-lg border border-[#E2E2E2] bg-white pl-10 pr-3.5 py-2.5 text-sm text-[#171717] focus:border-[#171717] focus:outline-none"
            />
          </div>
          {query.includes("@") && (
            <Button
              type="button"
              variant="soft"
              onClick={() => addRecipient({ email: query })}
              title="Add typed email"
            >
              <Plus className="w-4 h-4" />
              Add
            </Button>
          )}
        </div>

        {searching && <p className="mt-1 text-[11px] text-[#737373]">Searching colleagues...</p>}

        {suggestions.length > 0 && (
          <ul className="mt-1.5 max-h-44 overflow-y-auto divide-y divide-[#F0F0F0] rounded-xl border border-[#EBEBEB] bg-[#FAFAFA]">
            {suggestions.map((u) => (
              <li key={u.id}>
                <button
                  type="button"
                  onClick={() => addRecipient(u)}
                  className="w-full px-3.5 py-2 text-left text-xs hover:bg-[#EFEFEF] flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="font-medium text-[#171717]">{u.name}</span>
                  <span className="text-[#6B7280]">{u.email}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Common Permission Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] px-3.5 py-2.5">
        <span className="text-xs font-medium text-[#525252]">Default / Bulk Permission:</span>
        <div className="flex items-center gap-2">
          {["VIEW", "DOWNLOAD"].map((perm) => (
            <button
              key={perm}
              type="button"
              onClick={() => applyCommonPermission(perm)}
              className={`rounded-lg px-3 py-1 text-xs font-semibold border transition-colors cursor-pointer ${
                commonPermission === perm
                  ? "bg-[#171717] text-white border-[#171717]"
                  : "bg-white text-[#525252] border-[#E2E2E2] hover:border-[#171717]"
              }`}
            >
              {perm === "VIEW" ? "Apply VIEW to All" : "Apply DOWNLOAD to All"}
            </button>
          ))}
        </div>
      </div>

      {/* Selected Recipient Chips */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-[#525252]">
          <span className="font-medium flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" />
            Selected Recipients ({selected.length})
          </span>
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => setSelected([])}
              className="text-rose-600 hover:underline cursor-pointer"
            >
              Clear all
            </button>
          )}
        </div>

        {selected.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E2E2E2] bg-[#FAFAFA] px-4 py-4 text-center text-xs text-[#737373]">
            No recipients selected yet. Search for registered colleagues above to add them.
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {selected.map((item) => (
              <div
                key={item.email}
                className="flex items-center gap-2 rounded-xl border border-[#EBEBEB] bg-white px-3 py-1.5 text-xs shadow-2xs"
              >
                <div className="min-w-0">
                  <p className="font-medium text-[#171717] leading-tight">{item.name}</p>
                  <p className="text-[11px] text-[#6B7280] leading-tight">{item.email}</p>
                </div>
                <select
                  aria-label={`Permission for ${item.email}`}
                  value={item.permission}
                  onChange={(e) => updateRecipientPermission(item.email, e.target.value)}
                  className="rounded-md border border-[#E2E2E2] bg-[#FAFAFA] px-1.5 py-1 text-[11px] font-semibold text-[#171717]"
                >
                  <option value="VIEW">VIEW</option>
                  <option value="DOWNLOAD">DOWNLOAD</option>
                </select>
                <button
                  type="button"
                  onClick={() => removeRecipient(item.email)}
                  aria-label={`Remove ${item.email}`}
                  className="rounded-md p-1 text-[#737373] hover:bg-[#FFF2F0] hover:text-rose-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2.5 pt-1">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button
          type="button"
          disabled={selected.length === 0}
          onClick={() => setConfirming(true)}
          className="gap-1.5"
        >
          <Share2 className="w-4 h-4" />
          Review & Share ({selected.length})
        </Button>
      </div>
    </div>
  );
}
