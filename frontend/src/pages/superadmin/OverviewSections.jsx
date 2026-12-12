import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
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
  AlertTriangle,
  Database,
  FileText,
  Flag,
  HardDrive,
  HeartPulse,
  LockKeyhole,
  RefreshCw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { superAdminService } from "../../services/superAdminService";
import { PageHeader } from "../../components/common/PageHeader";
import { SuperAdminKpiCard as StatCard } from "./SuperAdminKpiCard";
import { Button } from "../../components/common/Button";
import { LoadingSkeleton } from "../../components/common/LoadingSkeleton";
import { extractErrorMessage, formatDateTime } from "../../utils/format";

// Section 1: Super Admin Dashboard Overview
export function SuperAdminDashboard() {
  const [summary, setSummary] = useState(null);
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [sumData, healthData] = await Promise.all([
        superAdminService.getDashboardSummary(),
        superAdminService.getSystemHealth(),
      ]);
      setSummary(sumData);
      setHealth(healthData);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load Super Admin dashboard."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={6} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Super Admin Dashboard"
        subtitle="System-wide security telemetry, governance metrics, and metadata oversight."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      {error && (
        <div className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* Privacy Safeguard Banner */}
      <div className="flex items-start gap-3 rounded-xl border border-[#B6D4EF] bg-[#F0F6FB] p-4">
        <ShieldCheck className="w-5 h-5 text-[#2563EB] shrink-0 mt-0.5" />
        <div className="text-xs text-sky-900 leading-relaxed">
          <span className="font-semibold">Zero Private Content Access Enforced:</span> This governance console provides aggregate counts, sharing telemetry, abuse reports, and tamper-evident audit verification only. Private document bytes remain strictly inaccessible to Super Admin.
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Registered Users"
          value={summary?.total_users ?? 0}
          icon={Users}
          hint={`${summary?.active_users ?? 0} active · ${summary?.suspended_users ?? 0} suspended`}
          tone="blue"
        />
        <StatCard
          label="Total Documents"
          value={summary?.total_documents ?? 0}
          icon={FileText}
          hint={`${summary?.trashed_documents ?? 0} in recycle bin · ${summary?.total_storage_formatted || "0 B"}`}
          tone="amber"
        />
        <StatCard
          label="Active Shares"
          value={summary?.active_shares ?? 0}
          icon={Share2}
          hint={`${summary?.revoked_shares ?? 0} revoked · ${summary?.total_shares ?? 0} total`}
          tone="rose"
        />
        <StatCard
          label="Security Alerts & Incidents"
          value={(summary?.open_incidents ?? 0) + (summary?.pending_reports ?? 0)}
          icon={ShieldAlert}
          hint={`${summary?.open_incidents ?? 0} open incidents · ${summary?.pending_reports ?? 0} pending reports`}
          tone="pink"
        />
      </div>

      {/* Secondary Operational Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#171717]">Authentication &amp; Lockouts (24h)</h2>
            <LockKeyhole className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="rounded-lg bg-[#FAFAFA] border border-[#EBEBEB] p-3">
              <p className="text-[11px] text-[#737373]">Failed Logins (24h)</p>
              <p className="text-xl font-bold text-[#171717] mt-0.5">{summary?.failed_logins_24h ?? 0}</p>
            </div>
            <div className="rounded-lg bg-[#FAFAFA] border border-[#EBEBEB] p-3">
              <p className="text-[11px] text-[#737373]">Pending Recovery Queue</p>
              <p className="text-xl font-bold text-[#171717] mt-0.5">{summary?.pending_deletion_users ?? 0}</p>
            </div>
          </div>
          <Link
            to="/super-admin/security"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] hover:underline"
          >
            Inspect security telemetry →
          </Link>
        </div>

        <div className="rounded-xl border border-[#EBEBEB] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#171717]">Infrastructure Health</h2>
            <HeartPulse className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between py-1 border-b border-[#F5F5F5]">
              <span className="text-[#525252]">Flask Service</span>
              <span className="font-semibold text-emerald-700">{health?.flask_status || "Healthy"}</span>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-[#F5F5F5]">
              <span className="text-[#525252]">MongoDB Atlas</span>
              <span className="font-semibold text-[#171717]">
                {health?.mongodb_connected ? `Connected (${health?.db_latency_ms ?? 0} ms)` : "Degraded"}
              </span>
            </div>
            <div className="flex items-center justify-between py-1">
              <span className="text-[#525252]">GridFS Storage</span>
              <span className="font-semibold text-[#171717]">
                {health?.gridfs_operational ? "Operational" : "Unavailable"}
              </span>
            </div>
          </div>
          <Link
            to="/super-admin/health"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] hover:underline"
          >
            View full system health →
          </Link>
        </div>

        <div className="rounded-xl border border-[#EBEBEB] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#171717]">Quick Governance Actions</h2>
            <Database className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="grid grid-cols-1 gap-2">
            <Link
              to="/super-admin/reports"
              className="flex items-center justify-between rounded-lg border border-[#EBEBEB] px-3 py-2 text-xs font-medium text-[#171717] hover:bg-[#F5F7FA]"
            >
              <span className="flex items-center gap-2"><Flag className="w-3.5 h-3.5 text-amber-600" /> Review Pending Reports</span>
              <span className="font-bold text-[#2563EB]">{summary?.pending_reports ?? 0}</span>
            </Link>
            <Link
              to="/super-admin/incidents"
              className="flex items-center justify-between rounded-lg border border-[#EBEBEB] px-3 py-2 text-xs font-medium text-[#171717] hover:bg-[#F5F7FA]"
            >
              <span className="flex items-center gap-2"><AlertTriangle className="w-3.5 h-3.5 text-rose-600" /> Open Security Incidents</span>
              <span className="font-bold text-[#2563EB]">{summary?.open_incidents ?? 0}</span>
            </Link>
            <Link
              to="/super-admin/audit-logs"
              className="flex items-center justify-between rounded-lg border border-[#EBEBEB] px-3 py-2 text-xs font-medium text-[#171717] hover:bg-[#F5F7FA]"
            >
              <span className="flex items-center gap-2"><ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Verify Hash Chain &amp; Audit Logs</span>
              <span className="text-[#737373]">{formatDateTime(summary?.generated_at).slice(0, 10) || "Live"}</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

// Section 2: Analytics & Reports
const PIE_COLORS = ["#2563EB", "#10B981", "#F59E0B", "#E11D48", "#6366F1"];

export function SuperAdminAnalytics() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await superAdminService.getAnalyticsOverview();
      setData(res);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to load platform analytics."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={6} />;

  const permissionBreakdown = [
    { name: "VIEW Shares", value: data?.permission_breakdown?.VIEW || 0 },
    { name: "DOWNLOAD Shares", value: data?.permission_breakdown?.DOWNLOAD || 0 },
  ];

  const reportSummary = Object.entries(data?.report_status_summary || {}).map(([name, value]) => ({
    name,
    value,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Analytics & Reports"
        subtitle="14-day user registrations, upload velocity, sharing volume, and security outcomes."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      {error && (
        <div className="rounded-xl border border-rose-200 bg-[#FFF2F0] px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#171717] mb-1">Daily Activity Trends (14 Days)</h2>
          <p className="text-xs text-[#737373] mb-4">New users, document uploads, and sharing events across TrustVault.</p>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.trends || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EBEBEB" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} tickFormatter={(d) => String(d).slice(5)} />
                <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="registrations" name="Users" fill="#2563EB" radius={[3, 3, 0, 0]} />
                <Bar dataKey="uploads" name="Uploads" fill="#10B981" radius={[3, 3, 0, 0]} />
                <Bar dataKey="shares" name="Shares" fill="#6366F1" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-[#EBEBEB] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#171717] mb-1">Active Permission Split</h2>
          <p className="text-xs text-[#737373] mb-4">Active VIEW vs DOWNLOAD authorizations across non-revoked shares.</p>
          <div className="h-[260px] w-full flex items-center justify-center">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={permissionBreakdown}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={55}
                  outerRadius={90}
                  paddingAngle={4}
                  label
                >
                  {permissionBreakdown.map((_, idx) => (
                    <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#171717] mb-3">Security &amp; Outcome Summary</h2>
          <div className="grid grid-cols-3 gap-3">
            {Object.entries(data?.security_outcome_summary || {}).map(([k, v]) => (
              <div key={k} className="rounded-lg border border-[#EBEBEB] bg-[#FAFAFA] p-3">
                <p className="text-[11px] font-medium uppercase text-[#737373]">{k}</p>
                <p className="text-xl font-bold text-[#171717] mt-1">{v}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[#EBEBEB] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#171717] mb-3">Spam &amp; User Report Outcomes</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {reportSummary.map((r) => (
              <div key={r.name} className="rounded-lg border border-[#EBEBEB] bg-[#FAFAFA] p-3">
                <p className="text-[11px] font-medium capitalize text-[#737373]">{r.name}</p>
                <p className="text-xl font-bold text-[#171717] mt-1">{r.value}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
