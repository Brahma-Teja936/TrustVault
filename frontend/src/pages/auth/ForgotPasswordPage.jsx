import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link } from "react-router-dom";
import { ArrowLeft, Mail, ShieldCheck } from "lucide-react";
import { authService } from "../../services/authService";
import { forgotPasswordSchema } from "../../schemas/validationSchemas";
import { FormInput } from "../../components/common/FormControls";
import { Button } from "../../components/common/Button";
import { extractErrorMessage } from "../../utils/format";

export function ForgotPasswordPage() {
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = async (values) => {
    setError("");
    setStatusMessage("");
    try {
      const res = await authService.forgotPassword(values.email);
      setStatusMessage(
        res?.message || "If an account exists for that email, password reset instructions have been sent."
      );
    } catch (err) {
      setError(extractErrorMessage(err, "Unable to process password reset request."));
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
            <h1 className="text-lg font-semibold text-[#171717] leading-tight">Forgot Password</h1>
            <p className="text-xs text-[#737373]">Request a password recovery link</p>
          </div>
        </div>

        {statusMessage && (
          <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
            {statusMessage}
          </div>
        )}

        {error && (
          <div role="alert" className="mb-4 rounded-xl border border-amber-200 bg-[#FBF8E9] px-3.5 py-2.5 text-xs text-amber-900">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <FormInput
            id="forgot-email"
            label="Work email"
            type="email"
            placeholder="name@company.com"
            error={errors.email?.message}
            {...register("email")}
          />

          <Button type="submit" disabled={isSubmitting} className="w-full py-2.5">
            <Mail className="w-4 h-4" />
            {isSubmitting ? "Submitting..." : "Send reset link"}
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
