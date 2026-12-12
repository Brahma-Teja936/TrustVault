import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { loginSchema } from "../../schemas/validationSchemas";
import { FormInput } from "../../components/common/FormControls";
import { Button } from "../../components/common/Button";
import { extractErrorMessage } from "../../utils/format";

export function LoginPage() {
  const { user, login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const rawNext = searchParams.get("next") || location.state?.from?.pathname || "/dashboard";
  const nextDestination =
    rawNext.startsWith("/") && !rawNext.startsWith("//") && !rawNext.startsWith("/login")
      ? rawNext
      : "/dashboard";

  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState("");

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "", rememberMe: false },
  });

  if (user) {
    return <Navigate to={nextDestination} replace />;
  }

  const onSubmit = async (values) => {
    setServerError("");
    try {
      await login(values.email, values.password);
      toast.success("Welcome back to TrustVault.");
      navigate(nextDestination, { replace: true });
    } catch (err) {
      setServerError(extractErrorMessage(err, "Invalid email or password."));
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F5F5F5] p-4">
      <div className="w-full max-w-[420px] rounded-2xl border border-[#EBEBEB] bg-white p-8 shadow-2xs">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#171717] text-white">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-[#171717] leading-tight">Sign in</h1>
              <p className="text-xs text-[#737373]">TrustVault Confidential Workspace</p>
            </div>
          </div>
          <span className="rounded-full bg-[#F0F6FB] border border-[#B6D4EF]/70 px-2.5 py-0.5 text-[11px] font-medium text-sky-800">
            Session Auth
          </span>
        </div>

        {serverError && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-rose-200 bg-[#FFF2F0] px-3.5 py-2.5 text-xs font-medium text-rose-700"
          >
            {serverError}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <FormInput
            id="login-email"
            label="Work email"
            type="email"
            autoComplete="email"
            placeholder="name@company.com"
            error={errors.email?.message}
            {...register("email")}
          />

          <FormInput
            id="login-password"
            label="Password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            placeholder="••••••••"
            error={errors.password?.message}
            rightSlot={
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="text-[#737373] hover:text-[#171717] cursor-pointer"
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            }
            {...register("password")}
          />

          <div className="flex items-center justify-between text-xs">
            <label className="flex items-center gap-2 text-[#525252] cursor-pointer">
              <input type="checkbox" className="h-3.5 w-3.5 accent-[#171717]" {...register("rememberMe")} />
              Keep session active
            </label>
            <Link to="/forgot-password" className="font-medium text-[#171717] hover:underline">
              Forgot password?
            </Link>
          </div>

          <Button type="submit" disabled={isSubmitting} className="w-full py-2.5">
            <Lock className="w-4 h-4" />
            {isSubmitting ? "Signing in..." : "Sign in"}
          </Button>
        </form>

        <p className="mt-6 text-center text-xs text-[#6B7280]">
          Don&apos;t have an account?{" "}
          <Link to="/register" className="font-semibold text-[#171717] hover:underline">
            Create an account
          </Link>
        </p>
      </div>
    </div>
  );
}
