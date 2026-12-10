import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Eye, EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import { authService } from "../../services/authService";
import { useToast } from "../../context/ToastContext";
import { resetPasswordSchema } from "../../schemas/validationSchemas";
import { FormInput } from "../../components/common/FormControls";
import { Button } from "../../components/common/Button";
import { extractErrorMessage } from "../../utils/format";

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const tokenFromUrl = searchParams.get("token") || "";
  const toast = useToast();
  const navigate = useNavigate();

  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { token: tokenFromUrl, password: "", confirmPassword: "" },
  });

  const onSubmit = async (values) => {
    setError("");
    try {
      await authService.resetPassword({
        token: values.token,
        password: values.password,
      });
      toast.success("Password has been reset. Please sign in.");
      navigate("/login");
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to reset password."));
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F5F5F5] p-4">
      <div className="w-full max-w-[420px] rounded-2xl border border-[#EBEBEB] bg-white p-8 shadow-2xs">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#171717] text-white">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[#171717] leading-tight">Reset Password</h1>
            <p className="text-xs text-[#737373]">Choose a strong new password</p>
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-4 rounded-xl border border-amber-200 bg-[#FBF8E9] px-3.5 py-2.5 text-xs text-amber-900">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          {!tokenFromUrl && (
            <FormInput
              id="reset-token"
              label="Reset token"
              placeholder="Paste recovery token"
              error={errors.token?.message}
              {...register("token")}
            />
          )}

          <FormInput
            id="reset-password"
            label="New password"
            type={showPw ? "text" : "password"}
            placeholder="Min 8 chars, upper, lower & number"
            error={errors.password?.message}
            rightSlot={
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                className="text-[#737373] hover:text-[#171717] cursor-pointer"
                aria-label={showPw ? "Hide password" : "Show password"}
              >
                {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            }
            {...register("password")}
          />

          <FormInput
            id="reset-confirm"
            label="Confirm new password"
            type={showPw ? "text" : "password"}
            placeholder="Re-enter new password"
            error={errors.confirmPassword?.message}
            {...register("confirmPassword")}
          />

          <Button type="submit" disabled={isSubmitting} className="w-full py-2.5">
            <KeyRound className="w-4 h-4" />
            {isSubmitting ? "Resetting..." : "Reset password"}
          </Button>
        </form>

        <div className="mt-6 text-center">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#525252] hover:text-[#171717]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to login
          </Link>
        </div>
      </div>
    </div>
  );
}
