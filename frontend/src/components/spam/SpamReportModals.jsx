import { useEffect, useState } from "react";
import { Flag, ShieldBan } from "lucide-react";
import {
  DOCUMENT_SPAM_REASONS,
  spamService,
  USER_REPORT_REASONS,
} from "../../services/spamService";
import { useToast } from "../../context/ToastContext";
import { Modal } from "../common/Modal";
import { Button } from "../common/Button";
import { FormSelect, FormTextarea } from "../common/FormControls";
import { extractErrorMessage } from "../../utils/format";

export function ReportSpamModal({ open, document, onClose, onReported }) {
  const toast = useToast();
  const [reason, setReason] = useState(DOCUMENT_SPAM_REASONS[0]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setReason(DOCUMENT_SPAM_REASONS[0]);
      setError("");
      setSubmitting(false);
    }
  }, [open]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!document) return;
    setSubmitting(true);
    setError("");
    try {
      await spamService.reportDocumentAsSpam({ document_id: document.id, reason });
      toast.success(`"${document.original_filename}" moved to your Spam folder.`);
      onReported?.(document);
      onClose?.();
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to report document as spam."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} title="Report Document as Spam" onClose={() => !submitting && onClose?.()}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-3.5 text-xs space-y-1">
          <p className="font-semibold text-[#171717] break-words">{document?.original_filename}</p>
          <p className="text-[#6B7280]">
            Sender: {document?.owner?.name || "Colleague"}{" "}
            {document?.owner?.email ? `(${document.owner.email})` : ""}
          </p>
        </div>

        <p className="text-xs text-[#6B7280] leading-relaxed">
          Moving this document to your Spam folder hides it only from your Received Documents view. The original document and sender permissions remain unchanged.
        </p>

        <FormSelect
          id="spam-doc-reason"
          label="Reason (optional)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        >
          {DOCUMENT_SPAM_REASONS.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </FormSelect>

        {error && (
          <div role="alert" className="rounded-lg border border-rose-200 bg-[#FFF2F0] px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={submitting}>
            <ShieldBan className="w-4 h-4" />
            {submitting ? "Reporting..." : "Confirm Report as Spam"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ReportUserModal({ open, targetUser, documentId, onClose, onReported }) {
  const toast = useToast();
  const [reason, setReason] = useState(USER_REPORT_REASONS[0]);
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setReason(USER_REPORT_REASONS[0]);
      setDescription("");
      setError("");
      setSubmitting(false);
    }
  }, [open]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!targetUser) return;
    setSubmitting(true);
    setError("");
    try {
      await spamService.reportUser({
        reported_user_id: targetUser.id,
        reported_email: targetUser.email,
        document_id: documentId || undefined,
        reason,
        description,
      });
      toast.success("Report submitted for Super Admin review.");
      onReported?.();
      onClose?.();
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to submit user report."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} title="Report User" onClose={() => !submitting && onClose?.()}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-3.5 text-xs space-y-1">
          <p className="font-semibold text-[#171717]">
            {targetUser?.name || targetUser?.full_name || "Reported User"}
          </p>
          {targetUser?.email && <p className="text-[#6B7280]">{targetUser.email}</p>}
        </div>

        <FormSelect
          id="report-user-reason"
          label="Report reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        >
          {USER_REPORT_REASONS.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </FormSelect>

        <FormTextarea
          id="report-user-desc"
          label="Additional details (optional)"
          rows={3}
          maxLength={500}
          placeholder="Describe suspicious sharing or abusive activity..."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />

        {error && (
          <div role="alert" className="rounded-lg border border-rose-200 bg-[#FFF2F0] px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            <Flag className="w-4 h-4" />
            {submitting ? "Submitting..." : "Submit Report"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
