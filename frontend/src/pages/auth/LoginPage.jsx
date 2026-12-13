import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  ClipboardCheck,
  Eye,
  EyeOff,
  Lock,
  RotateCcw,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { loginSchema } from "../../schemas/validationSchemas";
import { FormInput } from "../../components/common/FormControls";
import { Button } from "../../components/common/Button";
import { AccountRecoveryModal } from "../../components/security/AccountRecoveryModal";
import { SuperAdminLoginModal } from "../../components/security/SuperAdminLoginModal";
import { extractErrorMessage } from "../../utils/format";
import loginSecurityVisual from "../../assets/trustvault-login-security.jpg";

const PROJECT_FEATURES = [
  { title: "Secure Document Storage", icon: Lock },
  { title: "Controlled File Sharing", icon: Users },
  { title: "Permission-Based Access", icon: SlidersHorizontal },
  { title: "Instant Access Revocation", icon: ShieldOff },
  { title: "Tamper-Evident Audit Trail", icon: ClipboardCheck },
];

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
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [superAdminOpen, setSuperAdminOpen] = useState(() => searchParams.get("superAdmin") === "1");

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "", rememberMe: false },
  });

  if (user) {
    return <Navigate to={user.role === "super_admin" ? "/super-admin" : nextDestination} replace />;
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
    <div className="min-h-screen w-full grid grid-cols-1 lg:grid-cols-[minmax(0,68fr)_minmax(0,32fr)] xl:grid-cols-[minmax(0,70fr)_minmax(0,30fr)] bg-white overflow-x-hidden">
      {/* Left Section: Primary Login Workspace */}
      <section className="flex flex-col min-h-[auto] lg:min-h-screen bg-[#FAFAFA]">
        {/* Top-Left TrustVault Logo & Branding */}
        <header className="w-full px-6 pt-5 sm:px-10 sm:pt-7">
          <div className="inline-flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#171717] text-white">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <span className="block text-[15px] font-semibold tracking-tight text-[#171717] leading-none">
                TrustVault
              </span>
              <span className="block text-[11px] text-[#737373] mt-0.5 leading-none">
                Confidential Workspace
              </span>
            </div>
          </div>
        </header>

        {/* Horizontally & Vertically Centered Login Card inside Left Section */}
        <main className="flex-1 flex items-center justify-center px-4 py-8 sm:px-8 lg:py-6">
          <div className="w-full max-w-[420px] rounded-2xl border border-[#EBEBEB] bg-white p-7 sm:p-8 shadow-2xs">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h1 className="text-xl font-semibold text-[#171717] leading-tight">Welcome Back</h1>
                <p className="text-xs text-[#737373] mt-0.5">Sign in to your TrustVault workspace</p>
              </div>
              <span className="rounded-full bg-[#F0F6FB] border border-[#B6D4EF]/70 px-2.5 py-0.5 text-[11px] font-medium text-sky-800 shrink-0">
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

            <div className="mt-5 pt-4 border-t border-[#F0F0F0] space-y-3 text-center">
              <button
                type="button"
                onClick={() => setRecoveryOpen(true)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#B6D4EF] bg-[#F0F6FB] px-3.5 py-2 text-xs font-semibold text-sky-800 hover:bg-[#EAF2FF] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                Recover Deleted Account
              </button>

              <p className="text-xs text-[#6B7280]">
                Don&apos;t have an account?{" "}
                <Link to="/register" className="font-semibold text-[#171717] hover:underline">
                  Create an account
                </Link>
              </p>
            </div>
          </div>
        </main>
      </section>

      {/* Right Section (~30-32% on desktop): Compact Security Feature Panel */}
      <aside
        aria-label="Your Documents. Your Control."
        className="w-full lg:h-screen lg:sticky lg:top-0 flex flex-col justify-between rounded-none border-t border-[#E5E7EB] lg:border-t-0 lg:border-l lg:border-[#E5E7EB] bg-[#F5F7FA] px-5 py-5 sm:px-7 lg:px-7 xl:px-8"
      >
        <div className="w-full flex-1 flex flex-col justify-center">
          {/* Compact Vector Illustration */}
          <div className="mb-4 overflow-hidden rounded-xl border border-[#E5E7EB] bg-white tv-keep-light p-1.5 shadow-2xs">
            <img
              src={loginSecurityVisual}
              alt="TrustVault digital document, blue security shield, and permission-based sharing illustration"
              className="block w-full h-[108px] xl:h-[120px] object-contain object-center rounded-lg bg-white"
            />
          </div>

          <div className="mb-3">
            <h2 className="text-lg xl:text-xl font-bold tracking-tight text-[#172B4D] leading-tight">
              Your Documents. Your Control.
            </h2>
          </div>

          {/* Five Concise Key Security Features */}
          <ul className="divide-y divide-[#E5E7EB]">
            {PROJECT_FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <li
                  key={feature.title}
                  className="flex items-center gap-2.5 py-2.5 first:pt-1 last:pb-1"
                >
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EAF2FF] text-[#2563EB]"
                    aria-hidden="true"
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <span className="text-[13px] font-semibold text-[#172B4D] leading-snug">
                    {feature.title}
                  </span>
                </li>
              );
            })}
          </ul>

          <div className="mt-4 pt-3 border-t border-[#E5E7EB]">
            <button
              type="button"
              onClick={() => setSuperAdminOpen(true)}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#B6D4EF] bg-white px-4 py-2.5 text-xs font-semibold text-[#2563EB] hover:bg-[#EAF2FF] hover:border-[#93C5FD] transition-colors shadow-2xs cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              Super Admin Login
            </button>
          </div>
        </div>

        <footer className="mt-4 pt-3 border-t border-[#E5E7EB]">
          <p className="text-xs font-semibold text-[#172B4D]">
            Built for Privacy. Designed for Security.
          </p>
        </footer>
      </aside>

      <AccountRecoveryModal
        open={recoveryOpen}
        onClose={() => setRecoveryOpen(false)}
        onRecoveredEmail={(restoredEmail) => {
          setValue("email", restoredEmail, { shouldValidate: true });
          toast.success("Account restored. Please sign in with your credentials.");
        }}
      />

      <SuperAdminLoginModal
        open={superAdminOpen}
        onClose={() => setSuperAdminOpen(false)}
      />
    </div>
  );
}
