import { Link } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { Button } from "../components/common/Button";

export function AccessDenied() {
  return (
    <div className="min-h-[70vh] flex items-center justify-center p-4">
      <div className="max-w-md w-full rounded-2xl border border-[#EBEBEB] bg-white p-8 text-center shadow-2xs">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#FFF2F0] text-rose-600 border border-[#F1C5D8]/60">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-semibold text-[#171717]">Access Denied</h1>
        <p className="mt-2 text-sm text-[#6B7280]">
          You do not have permission to view this resource. Access permissions are enforced on the server.
        </p>
        <div className="mt-6">
          <Link to="/dashboard">
            <Button>Back to Dashboard</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
