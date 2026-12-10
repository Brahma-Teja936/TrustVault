import { Link } from "react-router-dom";
import { FileQuestion } from "lucide-react";
import { Button } from "../components/common/Button";

export function NotFound() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F5F5F5] p-4">
      <div className="max-w-md w-full rounded-2xl border border-[#EBEBEB] bg-white p-8 text-center shadow-2xs">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#F0F6FB] text-sky-800 border border-[#B6D4EF]/70">
          <FileQuestion className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-semibold text-[#171717]">Page Not Found</h1>
        <p className="mt-2 text-sm text-[#6B7280]">
          The page or document route you requested does not exist or is unavailable.
        </p>
        <div className="mt-6">
          <Link to="/dashboard">
            <Button>Return to Dashboard</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
