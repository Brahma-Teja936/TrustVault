import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import axios from "axios";

function App() {
  const [apiStatus, setApiStatus] = useState("checking");

  useEffect(() => {
    axios
      .get("/api/health", { withCredentials: true })
      .then((res) => setApiStatus(res.data?.status || "ok"))
      .catch(() => setApiStatus("offline"));
  }, []);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <div className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex items-center gap-3 mb-4">
          <div className="p-2.5 rounded-lg bg-slate-900 text-white">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-slate-900">TrustVault</h1>
            <p className="text-sm text-slate-500">Confidential Document Sharing</p>
          </div>
        </div>
        <p className="text-sm text-slate-600 mb-4">
          Phase 1 setup complete. Authentication, private S3 streaming, sharing, revocation, and
          tamper-evident audit logs will be added in upcoming phases.
        </p>
        <div className="flex items-center justify-between rounded-lg bg-slate-100 px-3.5 py-2.5 text-sm">
          <span className="font-medium text-slate-700">Backend API</span>
          <span
            className={`font-semibold ${
              apiStatus === "ok"
                ? "text-emerald-700"
                : apiStatus === "checking"
                ? "text-amber-600"
                : "text-slate-500"
            }`}
          >
            {apiStatus}
          </span>
        </div>
      </div>
    </div>
  );
}

export default App;
