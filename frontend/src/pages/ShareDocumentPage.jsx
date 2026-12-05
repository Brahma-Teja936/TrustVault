import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Search, Share2, Users } from "lucide-react";
import { documentsApi, sharingApi } from "../services/api";
import { useToast } from "../context/ToastContext";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { extractErrorMessage } from "../utils/format";

export function ShareDocumentPage() {
  const { id } = useParams();
  const toast = useToast();
  const navigate = useNavigate();

  const [doc, setDoc] = useState(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [suggestions, setSuggestions] = useState([]);
  const [permission, setPermission] = useState("VIEW");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    documentsApi
      .getMetadata(id)
      .then((res) => {
        if (active) setDoc(res.data?.document || null);
      })
      .catch((err) => {
        if (active) setError(extractErrorMessage(err, "Document not found."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  useEffect(() => {
    const trimmed = email.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await sharingApi.searchUsers(trimmed);
        setSuggestions(res.data?.users || []);
      } catch {
        setSuggestions([]);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [email]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await sharingApi.shareDocument(id, { email: email.trim(), permission });
      toast.success(`Granted ${permission} access to ${email.trim()}`);
      navigate(`/documents/${id}/shares`);
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to share document."));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <LoadingSpinner label="Loading document..." />;

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link to="/documents" className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100">
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Share Document</h1>
            <p className="text-sm text-slate-500">{doc?.original_filename || "Confidential document"}</p>
          </div>
        </div>
        <Link
          to={`/documents/${id}/shares`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Users className="w-3.5 h-3.5" />
          Manage recipients
        </Link>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
        <div>
          <label htmlFor="recipient-email" className="block text-sm font-medium text-slate-700 mb-1.5">
            Colleague email address
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
            <input
              id="recipient-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Search by registered email (min 3 chars)..."
              className="w-full rounded-lg border border-slate-300 pl-10 pr-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
            />
          </div>
          {suggestions.length > 0 && (
            <ul className="mt-1.5 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50">
              {suggestions.map((u) => (
                <li key={u.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail(u.email);
                      setSuggestions([]);
                    }}
                    className="w-full px-3.5 py-2 text-left text-sm hover:bg-slate-100 flex items-center justify-between"
                  >
                    <span className="font-medium text-slate-800">{u.name}</span>
                    <span className="text-xs text-slate-500">{u.email}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <span className="block text-sm font-medium text-slate-700 mb-2">Permission level</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label
              className={`cursor-pointer rounded-lg border p-3.5 transition-colors ${
                permission === "VIEW"
                  ? "border-slate-900 bg-slate-50"
                  : "border-slate-200 hover:border-slate-300"
              }`}
            >
              <input
                type="radio"
                name="permission"
                value="VIEW"
                checked={permission === "VIEW"}
                onChange={() => setPermission("VIEW")}
                className="sr-only"
              />
              <p className="text-sm font-semibold text-slate-900">VIEW Only</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Recipient can view in browser; server blocks downloads (403).
              </p>
            </label>

            <label
              className={`cursor-pointer rounded-lg border p-3.5 transition-colors ${
                permission === "DOWNLOAD"
                  ? "border-slate-900 bg-slate-50"
                  : "border-slate-200 hover:border-slate-300"
              }`}
            >
              <input
                type="radio"
                name="permission"
                value="DOWNLOAD"
                checked={permission === "DOWNLOAD"}
                onChange={() => setPermission("DOWNLOAD")}
                className="sr-only"
              />
              <p className="text-sm font-semibold text-slate-900">VIEW & DOWNLOAD</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Recipient can view and download copies via backend.
              </p>
            </label>
          </div>
        </div>

        <div className="flex justify-end gap-3">
          <Link
            to="/documents"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Share2 className="w-4 h-4" />
            {submitting ? "Sharing..." : "Grant Access"}
          </button>
        </div>
      </form>
    </div>
  );
}
