import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Bell,
  CheckCheck,
  Database,
  HeartPulse,
  KeyRound,
  Lock,
  RefreshCw,
  Settings,
  ShieldCheck,
  UserCog,
} from "lucide-react";
import { superAdminService } from "../../services/superAdminService";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { PageHeader } from "../../components/common/PageHeader";
import { SuperAdminKpiCard as StatCard } from "./SuperAdminKpiCard";
import { Button } from "../../components/common/Button";
import { LoadingSkeleton } from "../../components/common/LoadingSkeleton";
import { EmptyState } from "../../components/common/EmptyState";
import { FormInput, FormSelect } from "../../components/common/FormControls";
import { extractErrorMessage, formatBytes, formatDateTime } from "../../utils/format";

// Section 15: System Health
export function SuperAdminSystemHealth() {
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.getSystemHealth();
      setHealth(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="System Health"
        subtitle="Live connectivity diagnostics for Flask API, MongoDB Atlas, GridFS, and signing infrastructure."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Run Check
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <StatCard label="Flask Service" value={health?.flask_status || "healthy"} icon={HeartPulse} tone="blue" />
        <StatCard
          label="MongoDB Atlas Ping"
          value={`${health?.db_latency_ms ?? 0} ms`}
          icon={Database}
          hint={health?.mongodb_connected ? "Connected" : "Offline"}
          tone="amber"
        />
        <StatCard
          label="GridFS Storage"
          value={health?.gridfs_operational ? "Operational" : "Offline"}
          icon={ShieldCheck}
          tone="pink"
        />
        <StatCard
          label="Process Uptime"
          value={`${health?.uptime_seconds ?? 0}s`}
          icon={Activity}
          tone="rose"
        />
      </div>

      <div className="rounded-xl border border-[#EBEBEB] bg-white p-5">
        <h2 className="text-sm font-semibold text-[#171717] mb-3">Database Collection Metrics</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {Object.entries(health?.collections || {}).map(([name, count]) => (
            <div key={name} className="rounded-lg border border-[#EBEBEB] bg-[#FAFAFA] p-3">
              <p className="text-[11px] font-medium text-[#737373] truncate">{name}</p>
              <p className="text-lg font-bold text-[#171717] mt-0.5">{count}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// Section 16: API & Performance Monitoring
export function SuperAdminPerformance() {
  const [perf, setPerf] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.getPerformanceMonitoring();
      setPerf(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="API & Performance Monitoring"
        subtitle="Honest in-process request latency, response time percentiles, and HTTP status breakdown."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      <div className="rounded-xl border border-[#B6D4EF] bg-[#F0F6FB] px-4 py-3 text-xs text-sky-900">
        Telemetry Scope: {perf?.scope_note || "Collected inside this Flask application process."}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <StatCard label="Tracked Requests" value={perf?.total_requests_tracked ?? 0} icon={Activity} tone="blue" />
        <StatCard label="Avg Response Time" value={`${perf?.avg_response_ms ?? 0} ms`} icon={HeartPulse} tone="amber" />
        <StatCard label="p95 Response Time" value={`${perf?.p95_response_ms ?? 0} ms`} icon={Activity} tone="pink" />
        <StatCard label="Error Rate" value={`${perf?.error_rate_pct ?? 0}%`} icon={ShieldCheck} tone="rose" />
      </div>

      <div className="rounded-xl border border-[#EBEBEB] bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#EBEBEB]">
          <h2 className="text-sm font-semibold text-[#171717]">Recent Endpoint Latencies</h2>
        </div>
        {(perf?.slowest_endpoints || []).length === 0 ? (
          <EmptyState icon={Activity} title="No traffic captured yet" description="API timings appear as requests hit this worker." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAFAFA] border-b border-[#EBEBEB] text-[11px] uppercase text-[#737373]">
                <tr>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Path</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {perf.slowest_endpoints.map((r, i) => (
                  <tr key={i}>
                    <td className="px-4 py-2.5 font-semibold text-[#2563EB]">{r.method}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-[#171717]">{r.path}</td>
                    <td className="px-4 py-2.5">{r.status}</td>
                    <td className="px-4 py-2.5 font-semibold">{r.duration_ms} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// Section 17: Backup & Recovery Monitoring
export function SuperAdminBackups() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.getBackupsOverview();
      setData(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleRecordSnapshot = async (e) => {
    e.preventDefault();
    setCreating(true);
    try {
      await superAdminService.createBackupSnapshot(note.trim() || "Manual metadata checkpoint");
      toast.success("Metadata verification checkpoint logged.");
      setNote("");
      load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to record snapshot."));
    } finally {
      setCreating(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Backup & Recovery Monitoring"
        subtitle="Honest MongoDB Atlas storage posture and metadata checkpoint ledger."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      <div className="rounded-xl border border-[#B6D4EF] bg-[#F0F6FB] p-4 text-xs text-sky-900">
        <strong>Backup Architecture Notice:</strong> {data?.backup_strategy || "Full binary database & GridFS backups are managed at the MongoDB Atlas cluster layer. Super Admin records and audits metadata state checkpoints."}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Atlas Database"
          value={data?.atlas_connected ? "Available" : "Offline"}
          icon={Database}
          tone="blue"
        />
        <StatCard
          label="GridFS Stored Volume"
          value={formatBytes(data?.gridfs_bytes || 0)}
          icon={Database}
          tone="amber"
        />
        <StatCard
          label="Metadata Checkpoints"
          value={(data?.snapshots || []).length}
          icon={ShieldCheck}
          tone="pink"
        />
      </div>

      <form onSubmit={handleRecordSnapshot} className="rounded-xl border border-[#EBEBEB] bg-white p-5 flex flex-wrap gap-3 items-end">
        <div className="flex-1 min-w-[220px]">
          <FormInput
            id="backup-note"
            label="Checkpoint Verification Note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g., Pre-release governance verification checkpoint"
          />
        </div>
        <Button type="submit" disabled={creating}>
          <Database className="w-4 h-4" />
          {creating ? "Recording..." : "Record Metadata Checkpoint"}
        </Button>
      </form>

      <div className="rounded-xl border border-[#EBEBEB] bg-white overflow-hidden">
        {(data?.snapshots || []).length === 0 ? (
          <EmptyState icon={Database} title="No checkpoints recorded" description="Record a metadata checkpoint above." />
        ) : (
          <div className="divide-y divide-[#F0F0F0]">
            {data.snapshots.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs">
                <div>
                  <p className="font-semibold text-[#171717]">{s.note}</p>
                  <p className="text-[11px] text-[#737373]">
                    Users: {s.users_count} · Docs: {s.documents_count} · Audit Events: {s.audit_events_count} · {formatBytes(s.gridfs_bytes || 0)}
                  </p>
                </div>
                <span className="text-[#737373]">{formatDateTime(s.created_at)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// Section 18: Notifications & Alerts
export function SuperAdminNotifications() {
  const toast = useToast();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.listNotifications(1);
      setItems(res.notifications || []);
      window.dispatchEvent(new CustomEvent("tv:sa-notifications-updated"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const markRead = async (id) => {
    await superAdminService.markNotificationRead(id);
    load();
  };

  const markAll = async () => {
    await superAdminService.markAllNotificationsRead();
    toast.success("All Super Admin alerts marked read.");
    load();
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications & Security Alerts"
        subtitle="Dedicated alert queue for lockouts, abuse reports, and critical administrative events."
        actions={
          <Button variant="secondary" onClick={markAll} disabled={items.length === 0}>
            <CheckCheck className="w-4 h-4" />
            Mark All Read
          </Button>
        }
      />

      {items.length === 0 ? (
        <EmptyState icon={Bell} title="No security alerts" description="You are caught up on all Super Admin notifications." />
      ) : (
        <div className="space-y-2.5">
          {items.map((n) => (
            <div
              key={n.id}
              className={`rounded-xl border p-4 flex items-start justify-between gap-4 ${
                n.is_read ? "border-[#EBEBEB] bg-white" : "border-[#B6D4EF] bg-[#F0F6FB]"
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-xs font-semibold text-[#171717]">{n.title}</p>
                  {!n.is_read && <span className="h-2 w-2 rounded-full bg-[#2563EB]" />}
                </div>
                <p className="text-xs text-[#525252] mt-1">{n.message}</p>
                <p className="text-[11px] text-[#737373] mt-1">{formatDateTime(n.created_at)}</p>
              </div>
              {!n.is_read && (
                <Button size="sm" variant="secondary" onClick={() => markRead(n.id)}>
                  Mark Read
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Section 19: Admin Settings (Thresholds + Password Change + Security Questions Update, NO Admin Creation)
export function SuperAdminSettings() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // Password Change
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwA1, setPwA1] = useState("");
  const [pwA2, setPwA2] = useState("");
  const [changingPw, setChangingPw] = useState(false);

  // Security Questions Update
  const [sqPassword, setSqPassword] = useState("");
  const [q1Id, setQ1Id] = useState("saq1");
  const [sqA1, setSqA1] = useState("");
  const [q2Id, setQ2Id] = useState("saq2");
  const [sqA2, setSqA2] = useState("");
  const [updatingSq, setUpdatingSq] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.getSettings();
      setSettings(res);
      const assigned = res.assigned_security_questions || [];
      if (assigned.length === 2) {
        setQ1Id(assigned[0].id);
        setQ2Id(assigned[1].id);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveThresholds = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const updated = await superAdminService.updateSettings({
        failed_login_alert_threshold: Number(settings.failed_login_alert_threshold),
        lockout_alerts_enabled: Boolean(settings.lockout_alerts_enabled),
        maintenance_banner_enabled: Boolean(settings.maintenance_banner_enabled),
        maintenance_banner_message: settings.maintenance_banner_message || "",
      });
      setSettings((prev) => ({ ...prev, ...updated }));
      toast.success("Governance thresholds updated.");
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to update settings."));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setChangingPw(true);
    try {
      await superAdminService.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
        answer1: pwA1,
        answer2: pwA2,
      });
      toast.success("Super Admin password updated cleanly.");
      setCurrentPassword("");
      setNewPassword("");
      setPwA1("");
      setPwA2("");
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to update password."));
    } finally {
      setChangingPw(false);
    }
  };

  const handleUpdateQuestions = async (e) => {
    e.preventDefault();
    if (q1Id === q2Id) {
      toast.error("Choose two distinct security questions.");
      return;
    }
    setUpdatingSq(true);
    try {
      await superAdminService.updateSecurityQuestions({
        current_password: sqPassword,
        question1_id: q1Id,
        answer1: sqA1,
        question2_id: q2Id,
        answer2: sqA2,
      });
      toast.success("Super Admin security questions rotated.");
      setSqPassword("");
      setSqA1("");
      setSqA2("");
      load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to update security questions."));
    } finally {
      setUpdatingSq(false);
    }
  };

  if (loading || !settings) return <LoadingSkeleton rows={6} />;

  const assigned = settings.assigned_security_questions || [];
  const bank = settings.question_bank || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Super Admin Settings"
        subtitle="Manage security monitoring thresholds, rotate credentials, and update challenge questions. Single Super Admin policy enforced."
      />

      <form onSubmit={handleSaveThresholds} className="rounded-xl border border-[#EBEBEB] bg-white p-5 space-y-4">
        <h2 className="text-sm font-semibold text-[#171717] flex items-center gap-2">
          <Settings className="w-4 h-4 text-[#2563EB]" />
          Security &amp; Operations Thresholds
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormInput
            id="sa-threshold"
            label="Failed Login Alert Threshold"
            type="number"
            min={3}
            max={50}
            value={settings.failed_login_alert_threshold ?? 5}
            onChange={(e) =>
              setSettings((s) => ({ ...s, failed_login_alert_threshold: e.target.value }))
            }
          />
          <FormInput
            id="sa-retention"
            label="Audit Retention Horizon (Days)"
            type="text"
            disabled
            value={`${settings.audit_retention_days ?? 365} days (Immutable Hash Chain)`}
          />
        </div>
        <div className="flex flex-wrap gap-6 text-xs text-[#171717]">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settings.lockout_alerts_enabled)}
              onChange={(e) => setSettings((s) => ({ ...s, lockout_alerts_enabled: e.target.checked }))}
            />
            Send Security Incident Alerts on 3-Strike Lockouts
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settings.maintenance_banner_enabled)}
              onChange={(e) => setSettings((s) => ({ ...s, maintenance_banner_enabled: e.target.checked }))}
            />
            Display System Maintenance Notice Banner
          </label>
        </div>
        <div className="flex justify-end">
          <Button type="submit" disabled={savingSettings}>
            {savingSettings ? "Saving..." : "Save Governance Policy"}
          </Button>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleChangePassword} className="rounded-xl border border-[#EBEBEB] bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#171717] flex items-center gap-2">
            <Lock className="w-4 h-4 text-[#2563EB]" />
            Rotate Super Admin Password
          </h2>
          <FormInput
            id="sa-cur-pw"
            label="Current Password"
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
          <FormInput
            id="sa-new-pw"
            label="New Strong Password"
            type="password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
          {assigned[0] && (
            <FormInput
              id="sa-pw-a1"
              label={assigned[0].prompt}
              type="text"
              required
              value={pwA1}
              onChange={(e) => setPwA1(e.target.value)}
            />
          )}
          {assigned[1] && (
            <FormInput
              id="sa-pw-a2"
              label={assigned[1].prompt}
              type="text"
              required
              value={pwA2}
              onChange={(e) => setPwA2(e.target.value)}
            />
          )}
          <Button type="submit" disabled={changingPw} className="w-full">
            {changingPw ? "Updating Password..." : "Update Password"}
          </Button>
        </form>

        <form onSubmit={handleUpdateQuestions} className="rounded-xl border border-[#EBEBEB] bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#171717] flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#2563EB]" />
            Update Challenge Security Questions
          </h2>
          <FormInput
            id="sa-sq-pw"
            label="Re-enter Current Password"
            type="password"
            required
            value={sqPassword}
            onChange={(e) => setSqPassword(e.target.value)}
          />
          <FormSelect id="sa-upd-q1" label="Question 1" value={q1Id} onChange={(e) => setQ1Id(e.target.value)}>
            {bank.map((q) => (
              <option key={q.id} value={q.id}>
                {q.prompt}
              </option>
            ))}
          </FormSelect>
          <FormInput
            id="sa-upd-a1"
            label="Answer 1"
            type="text"
            required
            value={sqA1}
            onChange={(e) => setSqA1(e.target.value)}
          />
          <FormSelect id="sa-upd-q2" label="Question 2" value={q2Id} onChange={(e) => setQ2Id(e.target.value)}>
            {bank.map((q) => (
              <option key={q.id} value={q.id}>
                {q.prompt}
              </option>
            ))}
          </FormSelect>
          <FormInput
            id="sa-upd-a2"
            label="Answer 2"
            type="text"
            required
            value={sqA2}
            onChange={(e) => setSqA2(e.target.value)}
          />
          <Button type="submit" disabled={updatingSq} className="w-full">
            {updatingSq ? "Saving Questions..." : "Update Security Questions"}
          </Button>
        </form>
      </div>
    </div>
  );
}

// Section 20: Admin Profile
export function SuperAdminProfile() {
  const { updateUser } = useAuth();
  const toast = useToast();
  const [profile, setProfile] = useState(null);
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    superAdminService
      .getProfile()
      .then((res) => {
        if (!active) return;
        setProfile(res);
        setName(res.name || "");
        setBio(res.bio || "");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await superAdminService.updateProfile({ name, bio });
      setProfile(updated);
      updateUser({ name: updated.name });
      toast.success("Super Admin profile updated.");
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to update Super Admin profile."));
    } finally {
      setSaving(false);
    }
  };

  if (loading || !profile) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Super Admin Profile"
        subtitle="Manage your governance identity metadata. The designated Super Admin email and role remain locked."
      />

      <div className="rounded-xl border border-[#EBEBEB] bg-white p-6 space-y-5 max-w-2xl">
        <div className="flex items-center gap-3 pb-4 border-b border-[#F0F0F0]">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF2FF] text-[#2563EB]">
            <UserCog className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-bold text-[#171717]">{profile.name}</p>
            <p className="text-xs text-[#737373]">{profile.email} · Role: {profile.role}</p>
          </div>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <FormInput
            id="sa-prof-name"
            label="Display Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <FormInput id="sa-prof-email" label="Designated Root Email (Locked)" value={profile.email} disabled />
          <div>
            <label className="block text-xs font-medium text-[#171717] mb-1">Governance Title / Bio</label>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Principal TrustVault Security Administrator"
              className="w-full rounded-xl border border-[#D4D4D4] px-3 py-2 text-xs text-[#171717]"
            />
          </div>
          <div className="text-[11px] text-[#737373]">
            Last Login: {formatDateTime(profile.last_login_at)} · Security Questions:{" "}
            {profile.security_questions_configured ? "Configured" : "Pending"}
          </div>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving..." : "Save Profile"}
          </Button>
        </form>
      </div>
    </div>
  );
}
