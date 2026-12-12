import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { KeyRound, Lock } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { Button } from "../common/Button";
import { PasswordWorkflowModal } from "./PasswordWorkflowModal";

export function PasswordManagementSection() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [modalMode, setModalMode] = useState(null); // null | "update" | "forgot"

  return (
    <div className="rounded-2xl border border-[#EBEBEB] bg-white p-7 shadow-2xs space-y-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-[#171717]">Password Management</h2>
        <p className="text-xs text-[#6B7280]">
          Update your password with multi-step credential verification or reset a forgotten password using your configured security questions.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Button type="button" onClick={() => setModalMode("update")}>
          <Lock className="w-4 h-4" />
          Update Password
        </Button>
        <Button type="button" variant="outline" onClick={() => setModalMode("forgot")}>
          <KeyRound className="w-4 h-4" />
          Forgot Password
        </Button>
      </div>

      <PasswordWorkflowModal
        open={Boolean(modalMode)}
        mode={modalMode || "update"}
        defaultEmail={user?.email || ""}
        onClose={() => setModalMode(null)}
        onForgotCompleteToLogin={() => navigate("/login", { replace: true })}
      />
    </div>
  );
}
