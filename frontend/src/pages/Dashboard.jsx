import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  Clock,
  FileText,
  HardDrive,
  Inbox,
  Lock,
  Share2,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import {
  STORAGE_UPDATED_EVENT,
  dashboardService,
} from "../services/dashboardService";
import { SecurityHeroIllustration } from "../components/dashboard/SecurityHeroIllustration";
import { StatCard } from "../components/dashboard/StatCard";
import { DashboardPanel } from "../components/dashboard/DashboardPanel";
import { DocumentUploadForm } from "../components/documents/DocumentUploadForm";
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
import { extractErrorMessage, formatBytes, formatDateTime, formatShortDate } from "../utils/format";

const SHARE_CHART_COLORS = ["#2563EB", "#16A36A"];

export function Dashboard() {
  const { user, refreshStorage } = useAuth();
  const { isDark } = useTheme();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState(null);
  const [docAnalytics, setDocAnalytics] = useState(null);
  const [sharingAnalytics, setSharingAnalytics] = useState(null);
  const [activity, setActivity] = useState([]);
  const [storageData, setStorageData] = useState(null);
  const [securityData, setSecurityData] = useState(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const loadDashboard = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError("");
    try {
      const [sumRes, docsRes, shareRes, actRes, storRes, secRes] = await Promise.all([
        dashboardService.getSummary(),
        dashboardService.getDocuments(),
        dashboardService.getSharing(),
        dashboardService.getActivity(15),
        dashboardService.getStorage(),
        dashboardService.getSecurity(),
      ]);
      setSummary(sumRes);
      setDocAnalytics(docsRes);
      setSharingAnalytics(shareRes);
      setActivity(actRes);
      setStorageData(storRes);
      setSecurityData(secRes);
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to load dashboard analytics."));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    const onStorageSync = () => {
      loadDashboard({ silent: true });
    };
    window.addEventListener(STORAGE_UPDATED_EVENT, onStorageSync);
    return () => window.removeEventListener(STORAGE_UPDATED_EVENT, onStorageSync);
  }, [loadDashboard]);

  if (loading) return <LoadingSkeleton rows={6} />;

  const displayName = user?.full_name || user?.name || user?.email || "User";
  const todayLabel = new Date()
    .toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })
    .toUpperCase();

  const overview = summary?.personal_overview || {};
  const spamDeleted = summary?.spam_and_deleted || {};
  const storage = storageData || summary?.storage || {};
  const pct = Math.min(100, Math.max(0, Number(storage.usage_percentage || 0)));

  const axisColor = isDark ? "#8993A3" : "#737373";
  const gridColor = isDark ? "#292E3A" : "#EBEBEB";
  const tooltipStyle = {
    backgroundColor: isDark ? "#151821" : "#FFFFFF",
    borderColor: isDark ? "#292E3A" : "#EBEBEB",
    borderRadius: "10px",
    fontSize: "12px",
    color: isDark ? "#E2E6ED" : "#171717",
  };

  let barColor = "bg-[#2563EB]";
  if (pct >= 100) barColor = "bg-rose-600";
  else if (pct >= 90) barColor = "bg-orange-500";
  else if (pct >= 70) barColor = "bg-amber-500";

  return (
    <div className="space-y-6">
      {/* Welcome Hero + Quick Upload */}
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
              Monitor your personal storage quota, document distribution, sharing permissions, activity timeline, and security posture.
            </p>
          </div>

          <div className="pt-1">
            <Button type="button" onClick={() => setUploadModalOpen(true)} className="gap-2">
              <Upload className="w-4 h-4 shrink-0" />
              Quick Upload Document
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

      {/* A. Personal Overview (6 Statistic Cards) */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[#737373]">
          Personal Overview
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
          <StatCard
            label="My Documents"
            count={overview.total_documents ?? 0}
            subtitle="Uploaded files"
            icon={FileText}
            bgHex="#F6B39F"
            to="/documents"
          />
          <StatCard
            label="Shared By Me"
            count={overview.documents_shared_by_user ?? 0}
            subtitle={`${overview.active_share_grants ?? 0} active grants`}
            icon={Share2}
            bgHex="#F5DF91"
            to="/shared-by-me"
          />
          <StatCard
            label="Shared With Me"
            count={overview.documents_shared_with_user ?? 0}
            subtitle="Active received"
            icon={Inbox}
            bgHex="#F1C5D8"
            to="/shared-with-me"
          />
          <StatCard
            label="Favourites"
            count={overview.favourite_documents ?? 0}
            subtitle="Starred access"
            icon={Star}
            bgHex="#B6D4EF"
            to="/favourites"
          />
          <StatCard
            label="Spam"
            count={overview.spam_documents ?? 0}
            subtitle="Flagged by you"
            icon={ShieldBan}
            bgHex="#F6B39F"
            to="/spam"
          />
          <StatCard
            label="Deleted"
            count={overview.deleted_documents ?? 0}
            subtitle="In trash retention"
            icon={Trash2}
            bgHex="#F5DF91"
            to="/deleted-documents"
          />
        </div>
      </section>

      {/* B. Document Analytics & C. Sharing Analytics Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Document Analytics */}
        <DashboardPanel
          title="Document Analytics"
          count={docAnalytics?.total_uploaded ?? 0}
          icon={FileText}
          bgHex="#F0F6FB"
          viewAllTo="/documents"
        >
          <div className="rounded-xl bg-white p-3.5 border border-black/[0.04] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#171717]">
                By File Type (Deleted: {docAnalytics?.deleted_count ?? 0})
              </span>
              <span className="text-[#737373]">Total active: {docAnalytics?.total_uploaded ?? 0}</span>
            </div>
            <div className="h-[180px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={docAnalytics?.by_type || []} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="type" tick={{ fontSize: 11, fill: axisColor }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: axisColor }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="count" name="Documents" fill="#2563EB" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl bg-white p-3.5 border border-black/[0.04] space-y-2">
            <p className="text-xs font-medium text-[#171717]">Upload Activity (Last 14 Days)</p>
            <div className="h-[140px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={docAnalytics?.upload_activity || []} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(v) => v?.slice(5) || ""}
                    tick={{ fontSize: 10, fill: axisColor }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: axisColor }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Area type="monotone" dataKey="uploads" name="Uploads" stroke="#2563EB" fill="#2563EB" fillOpacity={0.18} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Recently Uploaded & Largest Lists */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-white p-3 border border-black/[0.04] space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#737373]">Recent Uploads</p>
              {(docAnalytics?.recent_documents || []).length === 0 ? (
                <p className="text-xs text-[#6B7280]">No uploads yet.</p>
              ) : (
                docAnalytics.recent_documents.slice(0, 3).map((d) => (
                  <Link key={d.id} to={`/documents/${d.id}`} className="flex items-center justify-between gap-2 text-xs hover:underline">
                    <span className="truncate font-medium text-[#171717]">{d.original_filename}</span>
                    <span className="text-[11px] text-[#737373] shrink-0">{formatShortDate(d.created_at)}</span>
                  </Link>
                ))
              )}
            </div>
            <div className="rounded-xl bg-white p-3 border border-black/[0.04] space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#737373]">Largest Files</p>
              {(docAnalytics?.largest_documents || []).length === 0 ? (
                <p className="text-xs text-[#6B7280]">No files stored.</p>
              ) : (
                docAnalytics.largest_documents.slice(0, 3).map((d) => (
                  <Link key={d.id} to={`/documents/${d.id}`} className="flex items-center justify-between gap-2 text-xs hover:underline">
                    <span className="truncate font-medium text-[#171717]">{d.original_filename}</span>
                    <span className="text-[11px] text-[#737373] shrink-0">{formatBytes(d.file_size)}</span>
                  </Link>
                ))
              )}
            </div>
          </div>
        </DashboardPanel>

        {/* Sharing Analytics */}
        <DashboardPanel
          title="Sharing Analytics"
          count={sharingAnalytics?.total_active_shares ?? 0}
          icon={Share2}
          bgHex="#FFF2F0"
          viewAllTo="/shared-by-me"
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <div className="rounded-xl bg-white p-3 border border-black/[0.04]">
              <p className="text-[10px] font-semibold uppercase text-[#737373]">Active VIEW</p>
              <p className="text-lg font-semibold text-[#171717]">{sharingAnalytics?.active_view_permissions ?? 0}</p>
            </div>
            <div className="rounded-xl bg-white p-3 border border-black/[0.04]">
              <p className="text-[10px] font-semibold uppercase text-[#737373]">Active DOWNLOAD</p>
              <p className="text-lg font-semibold text-[#171717]">{sharingAnalytics?.active_download_permissions ?? 0}</p>
            </div>
            <div className="rounded-xl bg-white p-3 border border-black/[0.04] col-span-2 sm:col-span-1">
              <p className="text-[10px] font-semibold uppercase text-[#737373]">Revoked</p>
              <p className="text-lg font-semibold text-[#171717]">{sharingAnalytics?.revoked_permissions ?? 0}</p>
            </div>
          </div>

          <div className="rounded-xl bg-white p-3.5 border border-black/[0.04] space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#171717]">Active VIEW vs DOWNLOAD Distribution</span>
              <span className="text-[11px] text-[#737373]">
                Received: {sharingAnalytics?.documents_received ?? 0}
              </span>
            </div>
            {(sharingAnalytics?.active_view_permissions || 0) + (sharingAnalytics?.active_download_permissions || 0) === 0 ? (
              <p className="py-8 text-center text-xs text-[#6B7280]">No active sharing permissions granted yet.</p>
            ) : (
              <div className="h-[175px] w-full flex items-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={sharingAnalytics?.permission_distribution || []}
                      dataKey="count"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={42}
                      outerRadius={68}
                      paddingAngle={3}
                    >
                      {(sharingAnalytics?.permission_distribution || []).map((entry, idx) => (
                        <Cell key={entry.name} fill={SHARE_CHART_COLORS[idx % SHARE_CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={tooltipStyle} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="space-y-2">
            {(sharingAnalytics?.recent_sharing_activity || []).length === 0 ? (
              <div className="rounded-xl bg-white px-4 py-5 text-center text-xs text-[#6B7280]">
                No recent sharing history recorded.
              </div>
            ) : (
              sharingAnalytics.recent_sharing_activity.slice(0, 3).map((share) => (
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
          </div>
        </DashboardPanel>
      </div>

      {/* E. Storage Analytics & D. Document Activity Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5">
          <DashboardPanel
            title="Storage Analytics (1 GB Allocation)"
            count={`${pct}%`}
            icon={HardDrive}
            bgHex="#FFFFFF"
            borderClass="border-[#EBEBEB]"
            viewAllTo="/documents"
          >
            <div className="rounded-xl bg-[#FAFAFA] p-4 border border-[#F0F0F0] space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#171717]">
                  {formatBytes(storage.used_bytes || 0)} used of 1 GB
                </span>
                <span className="text-[#6B7280]">
                  {formatBytes(storage.remaining_bytes ?? 1073741824)} remaining
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-[#EBEBEB] overflow-hidden">
                <div
                  style={{ width: `${pct}%` }}
                  className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                />
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                <div className="rounded-lg bg-white p-2.5 border border-[#EBEBEB]">
                  <p className="text-[10px] uppercase text-[#737373]">Stored Files</p>
                  <p className="text-sm font-semibold text-[#171717] mt-0.5">{storage.file_count ?? 0}</p>
                </div>
                <div className="rounded-lg bg-white p-2.5 border border-[#EBEBEB]">
                  <p className="text-[10px] uppercase text-[#737373]">Trashed Retained</p>
                  <p className="text-sm font-semibold text-[#171717] mt-0.5">
                    {formatBytes(storage.trashed_bytes || 0)}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-[#FAFAFA] p-3.5 border border-[#F0F0F0] space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#737373]">
                Storage by Document Type
              </p>
              <div className="space-y-1.5">
                {(storage.by_type || []).map((row) => (
                  <div key={row.type} className="flex items-center justify-between text-xs">
                    <span className="text-[#525252]">
                      {row.type} ({row.count})
                    </span>
                    <span className="font-medium text-[#171717]">{formatBytes(row.bytes)}</span>
                  </div>
                ))}
              </div>
            </div>

            {(storage.largest_documents || []).length > 0 && (
              <div className="rounded-xl bg-[#FAFAFA] p-3.5 border border-[#F0F0F0] space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#737373]">
                  Largest Stored Documents
                </p>
                {storage.largest_documents.slice(0, 3).map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-[#171717]">
                      {d.original_filename} {d.in_trash ? "(Trash)" : ""}
                    </span>
                    <span className="font-medium text-[#525252] shrink-0">{formatBytes(d.file_size)}</span>
                  </div>
                ))}
              </div>
            )}
          </DashboardPanel>
        </div>

        {/* D. Document Activity Timeline */}
        <div className="lg:col-span-7">
          <DashboardPanel
            title="Document Activity Timeline"
            count={activity.length}
            icon={Activity}
            bgHex="#FBF8E9"
            viewAllTo="/audit-logs"
          >
            {activity.length === 0 ? (
              <div className="rounded-xl bg-white px-4 py-8 text-center text-xs text-[#6B7280]">
                No document or reporting activity recorded yet.
              </div>
            ) : (
              activity.slice(0, 8).map((ev) => (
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
                        {ev.document_filename || ev.actor_email || "Account action"}
                      </p>
                      <p className="text-[11px] text-[#737373] flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatDateTime(ev.timestamp)}
                      </p>
                    </div>
                  </div>
                  <OutcomeBadge outcome={ev.outcome} />
                </div>
              ))
            )}
          </DashboardPanel>
        </div>
      </div>

      {/* F. Security Overview & G. Spam and Deleted Documents Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Security Overview */}
        <DashboardPanel
          title="Security Overview"
          icon={ShieldCheck}
          bgHex="#FFFFFF"
          borderClass="border-[#EBEBEB]"
          viewAllTo="/audit-logs"
        >
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl bg-[#FAFAFA] p-3 border border-[#F0F0F0]">
              <p className="text-[10px] font-semibold uppercase text-[#737373]">Active Grants</p>
              <p className="text-lg font-semibold text-[#171717]">
                {securityData?.active_sharing_permissions_count ?? 0}
              </p>
            </div>
            <div className="rounded-xl bg-[#FAFAFA] p-3 border border-[#F0F0F0]">
              <p className="text-[10px] font-semibold uppercase text-[#737373]">Failed Logins</p>
              <p className="text-lg font-semibold text-[#171717]">
                {securityData?.failed_login_attempts?.length ?? 0}
              </p>
            </div>
            <div className="rounded-xl bg-[#FAFAFA] p-3 border border-[#F0F0F0]">
              <p className="text-[10px] font-semibold uppercase text-[#737373]">Denied Attempts</p>
              <p className="text-lg font-semibold text-[#171717]">
                {securityData?.unauthorized_access_attempts?.length ?? 0}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#FAFAFA] p-3.5 border border-[#F0F0F0] space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#737373]">
              Recent Logins &amp; Security Events
            </p>
            {[...(securityData?.recent_logins || []).slice(0, 2), ...(securityData?.security_account_events || []).slice(0, 2)].length === 0 ? (
              <p className="text-xs text-[#6B7280]">No recent login or account security events.</p>
            ) : (
              [...(securityData?.recent_logins || []).slice(0, 2), ...(securityData?.security_account_events || []).slice(0, 2)].map((ev) => (
                <div key={ev.id} className="flex items-center justify-between gap-2 text-xs">
                  <AuditActionBadge action={ev.action} outcome={ev.outcome} metadata={ev.metadata} />
                  <span className="text-[11px] text-[#737373]">{formatDateTime(ev.timestamp)}</span>
                </div>
              ))
            )}
          </div>

          <div className="rounded-xl bg-[#FAFAFA] p-3.5 border border-[#F0F0F0] space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#737373]">
              Recent Access Revocations &amp; Security Alerts
            </p>
            {(securityData?.recent_revocations || []).slice(0, 2).map((rev) => (
              <div key={rev.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate text-[#171717]">
                  Revoked {rev.document?.original_filename || "document"} from {rev.recipient?.email}
                </span>
                <StatusBadge status="REVOKED" />
              </div>
            ))}
            {(securityData?.security_alerts || []).slice(0, 2).map((al) => (
              <div key={al.id} className="flex items-start gap-2 text-xs text-amber-800">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span className="truncate">{al.message}</span>
              </div>
            ))}
            {(securityData?.recent_revocations || []).length === 0 &&
              (securityData?.security_alerts || []).length === 0 && (
                <p className="text-xs text-[#6B7280]">No revocations or security alerts.</p>
              )}
          </div>
        </DashboardPanel>

        {/* G. Spam & Deleted Documents Overview */}
        <DashboardPanel
          title="Spam & Deleted Documents Overview"
          count={(spamDeleted.spam_count ?? 0) + (spamDeleted.deleted_count ?? 0)}
          icon={ShieldBan}
          bgHex="#FFFFFF"
          borderClass="border-[#EBEBEB]"
          viewAllTo="/spam"
        >
          <div className="grid grid-cols-2 gap-2.5">
            <Link to="/spam" className="rounded-xl bg-[#FAFAFA] p-3 border border-[#F0F0F0] hover:border-[#DEDEDE]">
              <p className="text-[10px] font-semibold uppercase text-[#737373]">Documents in Spam</p>
              <p className="text-lg font-semibold text-[#171717]">{spamDeleted.spam_count ?? 0}</p>
            </Link>
            <Link to="/deleted-documents" className="rounded-xl bg-[#FAFAFA] p-3 border border-[#F0F0F0] hover:border-[#DEDEDE]">
              <p className="text-[10px] font-semibold uppercase text-[#737373]">Deleted Documents</p>
              <p className="text-lg font-semibold text-[#171717]">{spamDeleted.deleted_count ?? 0}</p>
            </Link>
          </div>

          <div className="rounded-xl bg-[#FAFAFA] p-3.5 border border-[#F0F0F0] space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#737373]">
              Recently Flagged Spam (Recipient Only)
            </p>
            {(spamDeleted.recent_spam_reports || []).length === 0 ? (
              <p className="text-xs text-[#6B7280]">Your Spam folder is currently empty.</p>
            ) : (
              spamDeleted.recent_spam_reports.slice(0, 3).map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-[#171717]">{item.document_name}</span>
                  <span className="text-[11px] text-[#737373] shrink-0">{item.reason}</span>
                </div>
              ))
            )}
          </div>

          <div className="rounded-xl border border-[#B6D4EF]/70 bg-[#F0F6FB] px-3.5 py-3 text-xs text-sky-900 space-y-1">
            <p className="font-semibold flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              30-Day Account Recovery Policy
            </p>
            <p className="leading-relaxed">
              Soft-deleted accounts are eligible for full restoration within{" "}
              <strong>{spamDeleted.recovery_window_days ?? 30} days</strong>.{" "}
              {spamDeleted.security_questions_configured
                ? "Your two security questions are configured for recovery verification."
                : "Configure two security questions under Settings -> Security before account recovery."}
            </p>
          </div>
        </DashboardPanel>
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
            await refreshStorage();
            await loadDashboard({ silent: true });
          }}
          onCancel={() => setUploadModalOpen(false)}
        />
      </Modal>
    </div>
  );
}
