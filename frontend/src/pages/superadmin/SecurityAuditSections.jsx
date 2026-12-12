import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  History,
  LockKeyhole,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from "lucide-react";
import { superAdminService } from "../../services/superAdminService";
import { useToast } from "../../context/ToastContext";
import { PageHeader } from "../../components/common/PageHeader";
import { SuperAdminKpiCard as StatCard } from "./SuperAdminKpiCard";
import { Button } from "../../components/common/Button";
import { LoadingSkeleton } from "../../components/common/LoadingSkeleton";
import { EmptyState } from "../../components/common/EmptyState";
import { AuditActionBadge, OutcomeBadge } from "../../components/common/Badges";
import { Modal } from "../../components/common/Modal";
import { extractErrorMessage, formatDateTime } from "../../utils/format";

// Section 10: Security Monitoring & Threats
export function SuperAdminSecurityMonitoring() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.getSecurityEvents();
      setData(res);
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
        title="Security Monitoring & Threats"
        subtitle="Real-time failed logins, authorization denials, lockout triggers, and recovery rejections."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Failed Logins (24h)" value={data?.failed_logins_24h ?? 0} icon={ShieldAlert} tone="rose" />
        <StatCard label="Denied Requests (Total)" value={data?.denied_requests_total ?? 0} icon={LockKeyhole} tone="amber" />
        <StatCard label="Super Admin Lockout Events" value={data?.admin_lockout_events ?? 0} icon={ShieldCheck} tone="blue" />
      </div>

      <div className="rounded-xl border border-[#EBEBEB] bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#EBEBEB]">
          <h2 className="text-sm font-semibold text-[#171717]">Recent Security Telemetry</h2>
        </div>
        {(data?.events || []).length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No security alerts" description="No threat or denial telemetry recorded." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAFAFA] border-b border-[#EBEBEB] text-[11px] uppercase text-[#737373]">
                <tr>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Outcome</th>
                  <th className="px-4 py-3">Actor Role</th>
                  <th className="px-4 py-3">IP Address</th>
                  <th className="px-4 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {data.events.map((ev) => (
                  <tr key={ev.event_id}>
                    <td className="px-4 py-3">
                      <AuditActionBadge action={ev.action} outcome={ev.outcome} metadata={ev.details} />
                    </td>
                    <td className="px-4 py-3">
                      <OutcomeBadge outcome={ev.outcome} />
                    </td>
                    <td className="px-4 py-3 text-[#525252]">{ev.actor_role || "ANONYMOUS"}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#737373]">{ev.ip_address || "N/A"}</td>
                    <td className="px-4 py-3 text-[#737373]">{formatDateTime(ev.timestamp)}</td>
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

// Section 11: Security Incident Center
export function SuperAdminIncidents() {
  const toast = useToast();
  const [incidents, setIncidents] = useState([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [severity, setSeverity] = useState("medium");
  const [description, setDescription] = useState("");

  const [editTarget, setEditTarget] = useState(null);
  const [nextStatus, setNextStatus] = useState("Investigating");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await superAdminService.listIncidents(statusFilter);
      setIncidents(list);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await superAdminService.createIncident({ title, severity, description });
      toast.success("Security incident created and logged.");
      setCreateOpen(false);
      setTitle("");
      setSeverity("medium");
      setDescription("");
      load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to create incident."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (!editTarget) return;
    setSubmitting(true);
    try {
      await superAdminService.updateIncident(editTarget.id, { status: nextStatus, reason });
      toast.success("Incident updated in audit log.");
      setEditTarget(null);
      setReason("");
      load();
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to update incident."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Security Incident Center"
        subtitle="Track lockouts, escalated reports, and manual security investigations from triage to resolution."
        actions={
          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#171717]"
            >
              <option value="">All Statuses</option>
              <option value="Open">Open</option>
              <option value="Investigating">Investigating</option>
              <option value="Resolved">Resolved</option>
              <option value="Dismissed">Dismissed</option>
            </select>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="w-4 h-4" />
              New Incident
            </Button>
          </div>
        }
      />

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : incidents.length === 0 ? (
        <EmptyState icon={LockKeyhole} title="No security incidents" description="No incidents match the selected status." />
      ) : (
        <div className="space-y-3">
          {incidents.map((inc) => (
            <div key={inc.id} className="rounded-xl border border-[#EBEBEB] bg-white p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[#171717]">{inc.title}</span>
                    <span className="rounded-full bg-[#EAF2FF] border border-[#B6D4EF] px-2.5 py-0.5 text-[11px] font-semibold uppercase text-[#2563EB]">
                      {inc.severity}
                    </span>
                    <span className="rounded-full bg-[#FAFAFA] border border-[#E5E7EB] px-2.5 py-0.5 text-[11px] font-medium text-[#525252]">
                      {inc.status}
                    </span>
                  </div>
                  <p className="text-xs text-[#737373] mt-1">
                    Category: {inc.category} · Opened {formatDateTime(inc.created_at)}
                  </p>
                </div>

                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setEditTarget(inc);
                    setNextStatus(inc.status === "Open" ? "Investigating" : "Resolved");
                    setReason("");
                  }}
                >
                  Update Status
                </Button>
              </div>

              {inc.description && <p className="text-xs text-[#525252]">{inc.description}</p>}

              {(inc.notes || []).length > 0 && (
                <div className="border-t border-[#F0F0F0] pt-2.5 space-y-1">
                  {inc.notes.map((n, idx) => (
                    <p key={idx} className="text-[11px] text-[#737373]">
                      <strong className="text-[#171717]">{n.status || "Note"}:</strong> {n.note} ({formatDateTime(n.at)})
                    </p>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal open={createOpen} onClose={() => !submitting && setCreateOpen(false)} title="Create Security Incident">
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#171717] mb-1">Incident Title</label>
            <input
              type="text"
              required
              minLength={4}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Suspicious brute-force attempt investigation"
              className="w-full rounded-xl border border-[#D4D4D4] px-3 py-2 text-xs text-[#171717]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#171717] mb-1">Severity</label>
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              className="w-full rounded-xl border border-[#D4D4D4] px-3 py-2 text-xs text-[#171717]"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#171717] mb-1">Investigation Notes</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Summarize threat signals and initial containment details..."
              className="w-full rounded-xl border border-[#D4D4D4] px-3 py-2 text-xs text-[#171717]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Creating..." : "Create Incident"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editTarget)} onClose={() => !submitting && setEditTarget(null)} title="Update Incident Status">
        <form onSubmit={handleUpdate} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#171717] mb-1">New Status</label>
            <select
              value={nextStatus}
              onChange={(e) => setNextStatus(e.target.value)}
              className="w-full rounded-xl border border-[#D4D4D4] px-3 py-2 text-xs text-[#171717]"
            >
              <option value="Open">Open</option>
              <option value="Investigating">Investigating</option>
              <option value="Resolved">Resolved</option>
              <option value="Dismissed">Dismissed</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#171717] mb-1">Mandatory Investigation Reason</label>
            <textarea
              rows={3}
              required
              minLength={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Record findings justifying this status change..."
              className="w-full rounded-xl border border-[#D4D4D4] px-3 py-2 text-xs text-[#171717]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditTarget(null)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Updating..." : "Save Update"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// Section 12: System-Wide Immutable Audit Logs
export function SuperAdminAuditLogs() {
  const toast = useToast();
  const [events, setEvents] = useState([]);
  const [total, setTotal] = useState(0);
  const [action, setAction] = useState("ALL");
  const [outcome, setOutcome] = useState("ALL");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [verification, setVerification] = useState(null);
  const [verifying, setVerifying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.listAuditLogs({ action, outcome, q: search.trim(), limit: 120 });
      setEvents(res.events || []);
      setTotal(res.total || 0);
    } finally {
      setLoading(false);
    }
  }, [action, outcome, search]);

  useEffect(() => {
    load();
  }, [load]);

  const handleVerify = async () => {
    setVerifying(true);
    try {
      const res = await superAdminService.verifyAuditChain();
      setVerification(res);
      if (res.valid) {
        toast.success(`Hash chain verified (${res.verified_events ?? 0} records).`);
      } else {
        toast.error("Audit integrity check reported an anomaly.");
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, "Integrity verification failed."));
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Immutable Audit Logs"
        subtitle="System-wide append-only audit trail protected by SHA-256 hash chaining and Ed25519 checkpoints. Records cannot be edited or deleted."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={load}>
              <RefreshCw className="w-4 h-4" />
              Refresh
            </Button>
            <Button onClick={handleVerify} disabled={verifying}>
              <ShieldCheck className="w-4 h-4" />
              {verifying ? "Verifying..." : "Verify Hash Chain"}
            </Button>
          </div>
        }
      />

      {verification && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between ${
            verification.valid
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-[#FFF2F0] text-rose-800"
          }`}
        >
          <span>
            <strong>Chain Integrity:</strong> {verification.valid ? "VERIFIED INTACT" : "ANOMALY DETECTED"} · Verified{" "}
            {verification.verified_events ?? 0} entries · Checkpoints Verified:{" "}
            {verification.checkpoints_verified ? "Signed & Valid" : "Not Fully Signed"}
          </span>
          <span className="font-mono text-[11px]">{total} total records</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#EBEBEB] bg-white p-3.5">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search event ID, actor email, filename, action..."
          className="flex-1 min-w-[200px] rounded-lg border border-[#D4D4D4] px-3 py-1.5 text-xs text-[#171717]"
        />
        <select
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          className="rounded-lg border border-[#D4D4D4] bg-white px-3 py-1.5 text-xs text-[#171717]"
        >
          <option value="ALL">All Outcomes</option>
          <option value="SUCCESS">SUCCESS</option>
          <option value="DENIED">DENIED</option>
          <option value="FAILURE">FAILURE</option>
        </select>
        <input
          type="text"
          value={action === "ALL" ? "" : action}
          onChange={(e) => setAction(e.target.value.trim() || "ALL")}
          placeholder="Filter action (e.g. ADMIN_LOGIN)"
          className="w-52 rounded-lg border border-[#D4D4D4] px-3 py-1.5 text-xs text-[#171717]"
        />
      </div>

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : events.length === 0 ? (
        <EmptyState icon={History} title="No matching audit events" description="Adjust search or filters." />
      ) : (
        <div className="rounded-xl border border-[#EBEBEB] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAFAFA] border-b border-[#EBEBEB] text-[11px] uppercase text-[#737373]">
                <tr>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Outcome</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Hash</th>
                  <th className="px-4 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F0]">
                {events.map((ev) => (
                  <tr key={ev.event_id}>
                    <td className="px-4 py-3">
                      <AuditActionBadge action={ev.action} outcome={ev.outcome} metadata={ev.details} />
                    </td>
                    <td className="px-4 py-3">
                      <OutcomeBadge outcome={ev.outcome} />
                    </td>
                    <td className="px-4 py-3 text-[#525252]">
                      {ev.actor_email || ev.actor_role || "System"}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#737373]">
                      {String(ev.entry_hash || "").slice(0, 14)}…
                    </td>
                    <td className="px-4 py-3 text-[#737373]">{formatDateTime(ev.timestamp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// Section 13: Admin Activity History
export function SuperAdminActivityHistory() {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await superAdminService.getAdminActivityHistory({ limit: 100 });
      setEvents(list);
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
        title="Super Admin Activity History"
        subtitle="Chronological log of all administrative logins, account suspensions, security question updates, and report decisions."
        actions={
          <Button variant="secondary" onClick={load}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
        }
      />

      <div className="rounded-xl border border-[#EBEBEB] bg-white overflow-hidden">
        {events.length === 0 ? (
          <EmptyState icon={Clock} title="No admin activity recorded" description="No administrative events found." />
        ) : (
          <div className="divide-y divide-[#F0F0F0]">
            {events.map((ev) => (
              <div key={ev.event_id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <AuditActionBadge action={ev.action} outcome={ev.outcome} metadata={ev.details} />
                  <OutcomeBadge outcome={ev.outcome} />
                  <span className="font-medium text-[#171717]">{ev.actor_email || "super_admin"}</span>
                </div>
                <span className="text-[#737373]">{formatDateTime(ev.timestamp)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// Section 14: Security Policy & Access Review
export function SuperAdminSecurityPolicy() {
  const [policy, setPolicy] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminService.getSecurityPolicy();
      setPolicy(res);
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
        title="Security Policy & Access Review"
        subtitle="Live enforcement posture for single Super Admin isolation, authentication locks, and cryptographic verification."
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-5 space-y-2.5 text-xs">
          <h2 className="text-sm font-semibold text-[#171717] flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#2563EB]" />
            Active Security Controls
          </h2>
          {Object.entries(policy?.auth_policy || {}).map(([k, v]) => (
            <div key={k} className="flex items-center justify-between py-1 border-b border-[#F5F5F5]">
              <span className="text-[#525252] capitalize">{k.replace(/_/g, " ")}</span>
              <span className="font-semibold text-[#171717]">
                {typeof v === "boolean" ? (v ? "Enabled" : "Disabled") : String(v)}
              </span>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-[#EBEBEB] bg-white p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-[#171717] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            Role Governance &amp; Cryptographic Integrity
          </h2>
          <div className="rounded-lg border border-[#EBEBEB] bg-[#FAFAFA] p-3 space-y-1">
            <p>
              Super Admin Account Count:{" "}
              <strong className="text-[#171717]">{policy?.super_admin_count ?? 1}</strong> (Enforced Single Root Account)
            </p>
            <p>
              Ed25519 Checkpoint Signing Keys:{" "}
              <strong className={policy?.signing_keys_valid ? "text-emerald-700" : "text-rose-700"}>
                {policy?.signing_keys_valid ? "Valid Keypair Active" : "Not Configured / Invalid"}
              </strong>
            </p>
            <p>
              Audit Hash Chain Status:{" "}
              <strong className={policy?.audit_chain_valid ? "text-emerald-700" : "text-rose-700"}>
                {policy?.audit_chain_valid ? "Verified Intact" : "Check Required"}
              </strong>
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-[#EBEBEB] bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#EBEBEB]">
          <h2 className="text-sm font-semibold text-[#171717]">RBAC Permission Boundaries</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FAFAFA] border-b border-[#EBEBEB] text-[11px] uppercase text-[#737373]">
              <tr>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Document Content Access</th>
                <th className="px-4 py-3">Permitted Capabilities</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F0F0]">
              {(policy?.rbac_matrix || []).map((row) => (
                <tr key={row.role}>
                  <td className="px-4 py-3 font-semibold text-[#171717]">{row.role}</td>
                  <td className="px-4 py-3 text-[#525252]">{row.document_content_access}</td>
                  <td className="px-4 py-3 text-[#525252]">{(row.capabilities || []).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
