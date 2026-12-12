import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { PasswordWorkflowModal } from "../../components/security/PasswordWorkflowModal";

export function ForgotPasswordPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F5F5F5] p-4">
      <div className="w-full max-w-[440px] rounded-2xl border border-[#EBEBEB] bg-white p-8 shadow-2xs text-center space-y-4">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#171717] text-white">
          <ShieldCheck className="w-5 h-5" />
        </div>
        <h1 className="text-lg font-semibold text-[#171717]">Account Password Recovery</h1>
        <p className="text-xs text-[#6B7280]">
          Verify your identity using your two configured TrustVault security questions.
        </p>
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#525252] hover:text-[#171717]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to login
        </Link>
      </div>

      <PasswordWorkflowModal
        open
        mode="forgot"
        onClose={() => navigate("/login", { replace: true })}
        onForgotCompleteToLogin={() => navigate("/login", { replace: true })}
      />
    </div>
  );
}
