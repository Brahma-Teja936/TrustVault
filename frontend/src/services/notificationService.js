import { auditService } from "./auditService";

const READ_STORAGE_KEY = "tv_read_notification_ids";

function getReadIds() {
  try {
    const raw = sessionStorage.getItem(READ_STORAGE_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function saveReadIds(idSet) {
  try {
    sessionStorage.setItem(READ_STORAGE_KEY, JSON.stringify([...idSet]));
  } catch {
    // Ignore storage quota errors
  }
}

function mapEventToNotification(ev, currentUserId, readIds) {
  const docName = ev.document_filename || "a confidential document";
  const actor = ev.actor_email || "A colleague";
  let category = "Security";
  let title = ev.action;
  let description = `Recorded ${ev.action} (${ev.outcome})`;

  if (ev.action === "DOCUMENT_SHARE") {
    category = "Sharing";
    const isRecipient = ev.target_user_id === currentUserId;
    const perm = ev.metadata?.permission || "VIEW";
    if (ev.metadata?.operation === "update_permission" || ev.metadata?.operation === "update_active_share") {
      title = isRecipient ? "Your document permission was updated" : "Share permission updated";
      description = `${actor} set ${perm} permission on ${docName}.`;
    } else {
      title = isRecipient ? "A document was shared with you" : "Document shared with colleague";
      description = `${actor} granted ${perm} access to ${docName}.`;
    }
  } else if (ev.action === "DOCUMENT_REVOKE") {
    category = "Revocation";
    const isRecipient = ev.target_user_id === currentUserId;
    title = isRecipient ? "Your document access was revoked" : "Document access revoked";
    description = `${actor} revoked access to ${docName}.`;
  } else if (ev.action === "DOCUMENT_VIEW" || ev.action === "DOCUMENT_DOWNLOAD") {
    category = "Access";
    const verb = ev.action === "DOCUMENT_DOWNLOAD" ? "downloaded" : "viewed";
    title = ev.outcome === "DENIED" ? `Blocked ${verb} attempt` : `Document ${verb}`;
    description = `${actor} ${ev.outcome === "DENIED" ? "was denied" : verb} ${docName}.`;
  } else if (ev.action === "DOCUMENT_UPLOAD") {
    category = "Storage";
    title = "Document uploaded privately";
    description = `${docName} was encrypted and stored in private S3.`;
  } else if (ev.action === "LOGIN_FAILURE") {
    category = "Security Alert";
    title = "Failed sign-in attempt recorded";
    description = `Authentication failure (${ev.metadata?.reason || "invalid credentials"}).`;
  }

  return {
    id: ev.event_id || ev.id,
    category,
    title,
    description,
    documentId: ev.document_id || null,
    timestamp: ev.timestamp,
    outcome: ev.outcome,
    read: readIds.has(ev.event_id || ev.id),
  };
}

export const notificationService = {
  async list(currentUserId) {
    const events = await auditService.list({ limit: 50 });
    const relevant = events.filter((ev) =>
      [
        "DOCUMENT_SHARE",
        "DOCUMENT_REVOKE",
        "DOCUMENT_VIEW",
        "DOCUMENT_DOWNLOAD",
        "DOCUMENT_UPLOAD",
        "LOGIN_FAILURE",
      ].includes(ev.action)
    );
    const readIds = getReadIds();
    return relevant.map((ev) => mapEventToNotification(ev, currentUserId, readIds));
  },

  markAsRead(id) {
    const readIds = getReadIds();
    readIds.add(id);
    saveReadIds(readIds);
  },

  markAllAsRead(items) {
    const readIds = getReadIds();
    items.forEach((item) => readIds.add(item.id));
    saveReadIds(readIds);
  },
};
