import { Link } from "react-router-dom";
import { Modal } from "../common/Modal";
import { MultiUserSharePanel } from "./MultiUserSharePanel";

export function ShareDocumentModal({ open, document, onClose, onShared }) {
  return (
    <Modal
      open={open && Boolean(document)}
      title={`Share "${document?.original_filename || "Document"}"`}
      onClose={onClose}
    >
      <div className="space-y-4">
        <MultiUserSharePanel
          compact
          document={document}
          onShared={(res) => {
            onShared?.(res);
            if ((res?.failed_count || 0) === 0) {
              onClose?.();
            }
          }}
          onCancel={onClose}
        />

        {document?.id && (
          <div className="border-t border-[#EBEBEB] pt-3 flex items-center justify-between text-xs text-[#6B7280]">
            <span>Need to modify or revoke existing recipients?</span>
            <Link
              to={`/documents/${document.id}/sharing`}
              onClick={onClose}
              className="font-medium text-[#171717] hover:underline"
            >
              Manage Sharing
            </Link>
          </div>
        )}
      </div>
    </Modal>
  );
}
