import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Activity,
  Clock,
  FileText,
  Inbox,
  Lock,
  LogOut,
  Share2,
  ShieldCheck,
  Upload,
  Users,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { documentService } from "../services/documentService";
import { sharingService } from "../services/sharingService";
import { auditService } from "../services/auditService";
import { SecurityHeroIllustration } from "../components/dashboard/SecurityHeroIllustration";
import { StatCard } from "../components/dashboard/StatCard";
import { DashboardPanel } from "../components/dashboard/DashboardPanel";
import { DocumentUploadForm } from "../components/documents/DocumentUploadForm";
import { FavouriteButton } from "../components/documents/FavouriteButton";
import { Avatar } from "../components/common/Avatar";
import { Button } from "../components/common/Button";
import { Modal } from "../components/common/Modal";
import {
  AuditActionBadge,
  OutcomeBadge,
  PermissionBadge,
  StatusBadge,
} from "../components/common/Badges";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { extractErrorMessage, formatShortDate } from "../utils/format";

export function Dashboard() {
  const { user, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [myDocs, setMyDocs] = useState([]);
  const [sharedWithMe, setSharedWithMe] = useState([]);
  const [sharedByMe, setSharedByMe] = useState([]);
  const [events, setEvents] = useState([]);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const loadDashboard = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError("");
    try {
      const [mine, received, sent, auditEvents] = await Promise.all([
        documentService.listMine(),
        documentService.listSharedWithMe(),
        sharingService.listSharedByMe(),
        auditService.list({ limit: 8 }),
      ]);
      setMyDocs(mine);
      setSharedWithMe(received);
      setSharedByMe(sent);
      setEvents(auditEvents);
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to load dashboard data."));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logout();
      toast.info("Signed out of TrustVault.");
      navigate("/login", { replace: true });
    } finally {
      setSigningOut(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  const displayName = user?.full_name || user?.name || user?.email || "User";

  const todayLabel = new Date()
    .toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })
    .toUpperCase();

  const activeSharesSent = sharedByMe.filter((s) => s.status === "ACTIVE");
  const sharedDocsCount = myDocs.filter((d) => (d.share_count || 0) > 0).length;

  // Deduplicate active shared recipients for the bottom-right "Shared Users" panel
  const sharedUsersMap = new Map();
  activeSharesSent.forEach((s) => {
    const uid = s.shared_with_user_id;
    if (!sharedUsersMap.has(uid)) {
      sharedUsersMap.set(uid, {
        id: uid,
        name: s.recipient?.name || "Colleague",
        email: s.recipient?.email || "",
        docName: s.document?.original_filename || "Document",
        permission: s.permission,
        count: 1,
      });
    } else {
      const existing = sharedUsersMap.get(uid);
      existing.count += 1;
    }
  });
  const sharedUsers = Array.from(sharedUsersMap.values()).slice(0, 4);

  return (
    <div className="space-y-6">
      {/* Hero / Title Section matching Hilos UI + Security Illustration */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-5 rounded-2xl border border-[#EBEBEB] bg-[#FAFAFA]/70 p-5 sm:p-6">
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.09em] text-[#8C8C8C] mb-1.5">
              {todayLabel}
            </p>
            <h1 className="font-editorial text-2xl sm:text-[34px] font-medium tracking-tight text-[#171717] leading-tight break-words whitespace-normal">
              Welcome back, {displayName}
            </h1>
            <p className="mt-1.5 text-sm text-[#525252] leading-relaxed">
              Manage confidential documents, granular View and Download permissions, and tamper-evident audit trails.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              type="button"
              onClick={() => setUploadModalOpen(true)}
              className="gap-2"
            >
              <Upload className="w-4 h-4 shrink-0" />
              Quick Upload Document
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleSignOut}
              disabled={signingOut}
              className="gap-2 bg-white hover:bg-[#FFF2F0] hover:text-rose-700 hover:border-rose-200"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              {signingOut ? "Signing Out..." : "Sign Out"}
            </Button>
          </div>
        </div>

        <div className="flex justify-center md:justify-end shrink-0">
          <SecurityHeroIllustration className="w-36 h-26 sm:w-44 sm:h-32" />
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* 4 Horizontal Pastel Stat Cards (Screenshot 45) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Documents"
          count={myDocs.length}
          subtitle="Private encrypted storage"
          icon={FileText}
          bgHex="#F6B39F"
          to="/documents"
        />
        <StatCard
          label="Shared Documents"
          count={sharedDocsCount}
          subtitle={`${activeSharesSent.length} active recipient grants`}
          icon={Share2}
          bgHex="#F5DF91"
          to="/shared-by-me"
        />
        <StatCard
          label="Pending Requests"
          count={sharedWithMe.length}
          subtitle="Shared with your account"
          icon={Inbox}
          bgHex="#F1C5D8"
          to="/shared-with-me"
        />
        <StatCard
          label="My Activity"
          count={events.length}
          subtitle="Recent verified events"
          icon={Activity}
          bgHex="#B6D4EF"
          to="/audit-logs"
        />
      </div>

      {/* Middle Two-Column Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Left: Recent Documents (#F0F6FB) */}
        <DashboardPanel
          title="Recent Documents"
          count={myDocs.length}
          icon={FileText}
          bgHex="#F0F6FB"
          viewAllTo="/documents"
        >
          {myDocs.length === 0 ? (
            <div className="rounded-xl bg-white px-4 py-6 text-center text-xs text-[#6B7280]">
              No documents uploaded yet.{" "}
              <Link to="/upload" className="font-medium text-[#171717] underline">
                Upload one
              </Link>
            </div>
          ) : (
            myDocs.slice(0, 4).map((doc) => (
              <Link
                key={doc.id}
                to={`/documents/${doc.id}`}
                className="flex items-center justify-between gap-3 rounded-xl bg-white px-3.5 py-2.5 border border-black/[0.04] hover:border-black/15 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#F5F5F5] text-[#525252] shrink-0">
                    <FileText className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-[#171717] truncate">
                      {doc.original_filename}
                    </p>
                    <p className="text-[11px] text-[#737373]">
                      {doc.file_extension?.replace(".", "").toUpperCase()} ·{" "}
                      {doc.share_count > 0 ? `Shared (${doc.share_count})` : "Private"}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <FavouriteButton
                    documentId={doc.id}
                    isFavourite={Boolean(doc.is_favourite)}
                    onToggle={(nextFav) =>
                      setMyDocs((prev) =>
                        prev.map((d) => (d.id === doc.id ? { ...d, is_favourite: nextFav } : d))
                      )
                    }
                  />
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#EBEBEB] bg-[#FAFAFA] px-2 py-0.5 text-[11px] text-[#6B7280]">
                    {doc.share_count === 0 && <Lock className="w-2.5 h-2.5" />}
                    {formatShortDate(doc.created_at)}
                  </span>
                </div>
              </Link>
            ))
          )}
        </DashboardPanel>

        {/* Right: Recent Sharing Activity (#FFF2F0) */}
        <DashboardPanel
          title="Recent Sharing Activity"
          count={sharedByMe.length}
          icon={Share2}
          bgHex="#FFF2F0"
          viewAllTo="/shared-by-me"
        >
          {sharedByMe.length === 0 ? (
            <div className="rounded-xl bg-white px-4 py-6 text-center text-xs text-[#6B7280]">
              You have not shared any documents yet.
            </div>
          ) : (
            sharedByMe.slice(0, 4).map((share) => (
              <Link
                key={share.id}
                to={`/documents/${share.document_id}/sharing`}
                className="flex items-center justify-between gap-3 rounded-xl bg-white px-3.5 py-2.5 border border-black/[0.04] hover:border-black/15 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar name={share.recipient?.name || share.recipient?.email} size="sm" />
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-[#171717] truncate">
                      {share.recipient?.name || share.recipient?.email}
                    </p>
                    <p className="text-[11px] text-[#737373] truncate">
                      {share.document?.original_filename}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <PermissionBadge permission={share.permission} />
                  <StatusBadge status={share.status} />
                </div>
              </Link>
            ))
          )}
        </DashboardPanel>
      </div>

      {/* Bottom Two-Column Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Bottom Left: Recent Security Events (#FBF8E9) */}
        <div className="lg:col-span-7">
          <DashboardPanel
            title="Recent Security Events"
            count={events.length}
            icon={ShieldCheck}
            bgHex="#FBF8E9"
            viewAllTo="/audit-logs"
          >
            {events.length === 0 ? (
              <div className="rounded-xl bg-white px-4 py-6 text-center text-xs text-[#6B7280]">
                No security events recorded yet.
              </div>
            ) : (
              events.slice(0, 4).map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-xl bg-white px-3.5 py-2.5 border border-black/[0.04]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AuditActionBadge
                      action={ev.action}
                      outcome={ev.outcome}
                      metadata={ev.metadata}
                    />
                    <div className="min-w-0">
                      <p className="text-[12px] font-medium text-[#171717] truncate">
                        {ev.document_filename || ev.actor_email || "System action"}
                      </p>
                      <p className="text-[11px] text-[#737373] flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatShortDate(ev.timestamp)} · {ev.actor_email || "User"}
                      </p>
                    </div>
                  </div>
                  <OutcomeBadge outcome={ev.outcome} />
                </div>
              ))
            )}
          </DashboardPanel>
        </div>

        {/* Bottom Right: Shared Users (Clean White Bordered Panel) */}
        <div className="lg:col-span-5">
          <DashboardPanel
            title="Shared Users"
            count={sharedUsers.length}
            icon={Users}
            bgHex="#FFFFFF"
            borderClass="border-[#EBEBEB]"
            viewAllTo="/shared-by-me"
          >
            {sharedUsers.length === 0 ? (
              <div className="rounded-xl bg-[#FAFAFA] px-4 py-6 text-center text-xs text-[#6B7280]">
                No active shared recipients yet.
              </div>
            ) : (
              sharedUsers.map((u) => (
                <div
                  key={u.id}
                  className="flex items-center justify-between gap-3 rounded-xl bg-[#FAFAFA] px-3.5 py-2.5 border border-[#F0F0F0]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={u.name} size="sm" />
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-[#171717] truncate">{u.name}</p>
                      <p className="text-[11px] text-[#737373] truncate">
                        {u.docName}
                        {u.count > 1 ? ` +${u.count - 1} more` : ""}
                      </p>
                    </div>
                  </div>
                  <PermissionBadge permission={u.permission} />
                </div>
              ))
            )}
          </DashboardPanel>
        </div>
      </div>

      <Modal
        open={uploadModalOpen}
        title="Quick Upload Document"
        onClose={() => setUploadModalOpen(false)}
      >
        <DocumentUploadForm
          compact
          onUploaded={async () => {
            setUploadModalOpen(false);
            await loadDashboard({ silent: true });
          }}
          onCancel={() => setUploadModalOpen(false)}
        />
      </Modal>
    </div>
  );
}
