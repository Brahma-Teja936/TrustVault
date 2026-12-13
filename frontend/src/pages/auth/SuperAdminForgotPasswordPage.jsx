import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { PasswordWorkflowModal } from "../../components/security/PasswordWorkflowModal";

export function SuperAdminForgotPasswordPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const prefillEmail = searchParams.get("email") || "";

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F5F5F5] p-4">
      <div className="w-full max-w-[440px] rounded-2xl border border-[#EBEBEB] bg-white p-8 shadow-2xs text-center space-y-4">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#2563EB] text-white">
          <ShieldCheck className="w-5 h-5" />
        </div>
        <h1 className="text-lg font-semibold text-[#171717]">Super Admin Password Recovery</h1>
        <p className="text-xs text-[#6B7280]">
          Verify your identity using your two configured Super Admin security questions.
        </p>
        <Link
          to="/login?superAdmin=1"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#525252] hover:text-[#171717]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Super Admin login
        </Link>
      </div>

      <PasswordWorkflowModal
        open
        mode="forgot"
        accountScope="super_admin"
        defaultEmail={prefillEmail}
        onClose={() => navigate("/login?superAdmin=1", { replace: true })}
        onForgotCompleteToLogin={() => navigate("/login?superAdmin=1", { replace: true })}
      />
    </div>
  );
}
