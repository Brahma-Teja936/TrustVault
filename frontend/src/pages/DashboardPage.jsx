import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FileText, History, Share2, Upload, Users } from "lucide-react";
import { auditApi, documentsApi } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { OutcomeBadge } from "../components/Badges";
import { extractErrorMessage, formatDateTime } from "../utils/format";

export function DashboardPage() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [myDocs, setMyDocs] = useState([]);
  const [sharedDocs, setSharedDocs] = useState([]);
  const [recentEvents, setRecentEvents] = useState([]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const [mineRes, sharedRes, auditRes] = await Promise.all([
          documentsApi.listMine(),
          documentsApi.listSharedWithMe(),
          auditApi.list({ limit: 8 }),
        ]);
        if (!active) return;
        setMyDocs(mineRes.data?.documents || []);
        setSharedDocs(sharedRes.data?.documents || []);
        setRecentEvents(auditRes.data?.events || []);
      } catch (err) {
        if (active) setError(extractErrorMessage(err, "Failed to load dashboard."));
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  if (loading) return <LoadingSpinner label="Loading workspace overview..." />;

  const sharedWithOthersCount = myDocs.filter((d) => (d.share_count || 0) > 0).length;

  const stats = [
    {
      label: "Documents Uploaded",
      value: myDocs.length,
      icon: FileText,
      to: "/documents",
    },
    {
      label: "Shared With Others",
      value: sharedWithOthersCount,
      icon: Share2,
      to: "/documents",
    },
    {
      label: "Shared With Me",
      value: sharedDocs.length,
      icon: Users,
      to: "/shared",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Welcome back, {user?.name}</h1>
          <p className="text-sm text-slate-500 mt-1">
            All document access is verified server-side and recorded to the tamper-evident audit log.
          </p>
        </div>
        <Link
          to="/upload"
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 shrink-0"
        >
          <Upload className="w-4 h-4" />
          Upload Document
        </Link>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {stats.map((s) => {
          const Icon = s.icon;
          return (
            <Link
              key={s.label}
              to={s.to}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs hover:border-slate-300 transition-colors"
            >
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-slate-600">{s.label}</p>
                <div className="rounded-lg bg-slate-100 p-2 text-slate-700">
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <p className="mt-3 text-3xl font-semibold text-slate-900">{s.value}</p>
            </Link>
          );
        })}
      </div>

      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            <h2 className="text-base font-semibold text-slate-900">Recent Activity</h2>
          </div>
          <Link to="/audit" className="text-sm font-medium text-slate-700 hover:text-slate-900">
            View full audit log
          </Link>
        </div>

        {recentEvents.length === 0 ? (
          <p className="px-5 py-8 text-sm text-slate-500 text-center">No recent audit events recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Action</th>
                  <th className="px-5 py-3">Document</th>
                  <th className="px-5 py-3">Actor</th>
                  <th className="px-5 py-3">Outcome</th>
                  <th className="px-5 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {recentEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3 font-mono text-xs text-slate-800">{ev.action}</td>
                    <td className="px-5 py-3 text-slate-700">{ev.document_filename || "—"}</td>
                    <td className="px-5 py-3 text-slate-600">{ev.actor_email || ev.actor_id || "—"}</td>
                    <td className="px-5 py-3">
                      <OutcomeBadge outcome={ev.outcome} />
                    </td>
                    <td className="px-5 py-3 text-slate-500 whitespace-nowrap">{formatDateTime(ev.timestamp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
