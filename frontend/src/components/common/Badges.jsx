import { Download, Eye, Lock, Shield } from "lucide-react";

export function LockedBadge({ isLocked }) {
  if (!isLocked) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 border border-amber-200/80">
      <Lock className="w-3 h-3" />
      Locked
    </span>
  );
}

export function PermissionBadge({ permission }) {
  if (permission === "OWNER") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-xs font-medium text-[#171717] border border-[#E5E7EB]">
        <Shield className="w-3 h-3" />
        Owner
      </span>
    );
  }
  if (permission === "DOWNLOAD") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200/80">
        <Download className="w-3 h-3" />
        Download
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#F0F6FB] px-2.5 py-0.5 text-xs font-medium text-sky-800 border border-[#B6D4EF]/70">
      <Eye className="w-3 h-3" />
      View Only
    </span>
  );
}

export function StatusBadge({ status }) {
  if (status === "ACTIVE" || status === true || status === "AVAILABLE") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200/80">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
        {status === "AVAILABLE" ? "Private" : "Active"}
      </span>
    );
  }
  if (status === "PRIVATE") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#F5F5F5] px-2.5 py-0.5 text-xs font-medium text-[#525252] border border-[#E5E5E5]">
        <Lock className="w-3 h-3" />
        Private
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 border border-rose-200/80">
      <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
      {status === "REVOKED" ? "Revoked" : "Disabled"}
    </span>
  );
}

export function OutcomeBadge({ outcome }) {
  if (outcome === "SUCCESS") {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 border border-emerald-200/80">
        Success
      </span>
    );
  }
  if (outcome === "DENIED") {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 border border-amber-200/80">
        Denied
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-medium text-rose-700 border border-rose-200/80">
      {outcome || "Failure"}
    </span>
  );
}

const ACTION_BADGE_MAP = {
  LOGIN_SUCCESS: { label: "Login", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  USER_LOGIN: { label: "Login", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  LOGIN_FAILURE: { label: "Unauthorized Attempt", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  REGISTER: { label: "Register", cls: "bg-[#F5F5F5] text-[#171717] border-[#E5E5E5]" },
  USER_REGISTERED: { label: "Register", cls: "bg-[#F5F5F5] text-[#171717] border-[#E5E5E5]" },
  LOGOUT: { label: "Logout", cls: "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]" },
  USER_LOGOUT: { label: "Logout", cls: "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]" },
  DOCUMENT_UPLOAD: { label: "Upload", cls: "bg-[#FBF8E9] text-amber-900 border-[#F5DF91]" },
  DOCUMENT_UPLOADED: { label: "Upload", cls: "bg-[#FBF8E9] text-amber-900 border-[#F5DF91]" },
  DOCUMENT_VIEW: { label: "View", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  DOCUMENT_VIEWED: { label: "View", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  DOCUMENT_DOWNLOAD: { label: "Download", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  DOCUMENT_DOWNLOADED: { label: "Download", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  DOCUMENT_SHARE: { label: "Share", cls: "bg-[#FFF2F0] text-rose-800 border-[#F1C5D8]" },
  DOCUMENT_SHARED: { label: "Share", cls: "bg-[#FFF2F0] text-rose-800 border-[#F1C5D8]" },
  PERMISSION_CHANGED: { label: "Permission Changed", cls: "bg-[#FBF8E9] text-amber-900 border-[#F5DF91]" },
  DOCUMENT_REVOKE: { label: "Access Revoked", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  ACCESS_REVOKED: { label: "Access Revoked", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  DOCUMENT_DELETE: { label: "Deleted", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  DOCUMENT_DELETED: { label: "Deleted", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  DOCUMENT_PERMANENTLY_DELETED: { label: "Permanently Deleted", cls: "bg-rose-50 text-rose-800 border-rose-200" },
  DOCUMENT_RESTORE: { label: "Restore Attempt", cls: "bg-[#FBF8E9] text-amber-900 border-[#F5DF91]" },
  DOCUMENT_FAVOURITED: { label: "Favourited", cls: "bg-[#FBF8E9] text-amber-800 border-[#F5DF91]" },
  DOCUMENT_UNFAVOURITED: { label: "Unfavourited", cls: "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]" },
  BULK_DOCUMENT_SHARED: { label: "Bulk Share", cls: "bg-[#FFF2F0] text-rose-800 border-[#F1C5D8]" },
  BULK_ACCESS_REVOKED: { label: "Bulk Revoke", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  ACCESS_DENIED: { label: "Access Denied", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  DOCUMENT_MARKED_SPAM: { label: "Marked Spam", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  DOCUMENT_RESTORED_FROM_SPAM: { label: "Restored From Spam", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  SPAM_ITEM_REMOVED: { label: "Spam Removed", cls: "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]" },
  USER_REPORTED: { label: "User Reported", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  USER_REPORT_REVIEWED: { label: "Report Reviewed", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  USER_REPORT_DISMISSED: { label: "Report Dismissed", cls: "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]" },
  REPORTED_ACCOUNT_SUSPENDED: { label: "Account Suspended", cls: "bg-rose-50 text-rose-800 border-rose-200" },
  USER_BLOCKED: { label: "User Blocked", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  USER_UNBLOCKED: { label: "User Unblocked", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  PROFILE_UPDATED: { label: "Profile Updated", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  ACCOUNT_DELETED: { label: "Account Deleted", cls: "bg-rose-50 text-rose-800 border-rose-200" },
  ACCOUNT_RECOVERY_ATTEMPT: { label: "Recovery Attempt", cls: "bg-[#FBF8E9] text-amber-900 border-[#F5DF91]" },
  ACCOUNT_RESTORED: { label: "Account Restored", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  ACCOUNT_PERMANENTLY_DELETED: { label: "Account Purged", cls: "bg-rose-50 text-rose-800 border-rose-200" },
  SECURITY_QUESTIONS_CONFIGURED: { label: "Security Questions Set", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  SECURITY_QUESTIONS_UPDATED: { label: "Security Questions Updated", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  PASSWORD_CHANGE_ATTEMPTED: { label: "Password Change Attempt", cls: "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]" },
  PASSWORD_CHANGED: { label: "Password Changed", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  PASSWORD_CHANGE_FAILED: { label: "Password Change Failed", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  PASSWORD_RESET_FAILED: { label: "Recovery Failed", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  PASSWORD_RESET_COMPLETED: { label: "Password Reset", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  PASSWORD_RECOVERY_LOCKED: { label: "Recovery Locked", cls: "bg-rose-50 text-rose-800 border-rose-200" },
  AUDIT_LOG_VIEW: { label: "Audit View", cls: "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]" },
  AUDIT_INTEGRITY_CHECK: { label: "Integrity Check", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  ADMIN_ACTION: { label: "Admin Action", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  ADMIN_PROVISIONED: { label: "Admin Provisioned", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  ADMIN_AUTH_EMAIL_VERIFIED: { label: "Admin Email Check", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  ADMIN_AUTH_FAILURE: { label: "Admin Auth Failed", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  ADMIN_SQ_CONFIGURED: { label: "Admin SQ Set", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  ADMIN_SQ_VERIFIED: { label: "Admin SQ Verified", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  ADMIN_SQ_FAILURE: { label: "Admin SQ Failed", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  ADMIN_SQ_UPDATED: { label: "Admin SQ Updated", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  ADMIN_LOGIN: { label: "Super Admin Login", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  ADMIN_LOGOUT: { label: "Super Admin Logout", cls: "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]" },
  ADMIN_INCIDENT_CREATED: { label: "Incident Created", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  ADMIN_INCIDENT_UPDATED: { label: "Incident Updated", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  ADMIN_SETTINGS_UPDATED: { label: "Settings Updated", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  ADMIN_REPORT_ESCALATED: { label: "Report Escalated", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  DOCUMENT_LOCKED: { label: "Document Locked", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  DOCUMENT_UNLOCKED: { label: "Document Unlocked", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  DOCUMENT_PASSWORD_CREATED: { label: "Doc Password Set", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  DOCUMENT_PASSWORD_CHANGED: { label: "Doc Password Changed", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  DOCUMENT_PASSWORD_REMOVED: { label: "Doc Password Removed", cls: "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]" },
  DOCUMENT_PASSWORD_RESET: { label: "Doc Password Reset", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  DOCUMENT_PASSWORD_VERIFIED: { label: "Doc Password Verified", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  DOCUMENT_PASSWORD_VERIFY_FAILED: { label: "Doc Unlock Failed", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  ARCHIVE_PASSWORD_CONFIGURED: { label: "Archive Setup", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  ARCHIVE_UNLOCK_SUCCESS: { label: "Archive Unlocked", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  ARCHIVE_UNLOCK_FAILED: { label: "Archive Unlock Failed", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  ARCHIVE_AUTO_LOCKED: { label: "Archive Locked", cls: "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]" },
  ARCHIVE_ACCESS_DENIED: { label: "Archive Denied", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  ARCHIVE_PASSWORD_RESET: { label: "Archive Password Reset", cls: "bg-[#F0F6FB] text-sky-800 border-[#B6D4EF]" },
  DOCUMENT_ARCHIVED: { label: "Archived", cls: "bg-[#F5F5F5] text-[#171717] border-[#E5E5E5]" },
  DOCUMENT_RESTORED_FROM_ARCHIVE: { label: "Restored From Archive", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
};

export function AuditActionBadge({ action, outcome, metadata }) {
  if (outcome === "DENIED") {
    return (
      <span className="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium bg-rose-50 text-rose-700 border-rose-200">
        Unauthorized Attempt
      </span>
    );
  }
  if (action === "DOCUMENT_SHARE" && metadata?.operation?.includes("update")) {
    return (
      <span className="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium bg-[#FBF8E9] text-amber-900 border-[#F5DF91]">
        Permission Changed
      </span>
    );
  }
  const info = ACTION_BADGE_MAP[action] || {
    label: action,
    cls: "bg-[#F5F5F5] text-[#525252] border-[#E5E5E5]",
  };
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${info.cls}`}>
      {info.label}
    </span>
  );
}
