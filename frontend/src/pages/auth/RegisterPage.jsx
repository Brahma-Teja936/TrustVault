import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Eye, EyeOff, ShieldCheck, UserPlus } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { registerSchema } from "../../schemas/validationSchemas";
import { FormInput } from "../../components/common/FormControls";
import { Button } from "../../components/common/Button";
import { extractErrorMessage } from "../../utils/format";

function passwordStrength(pw = "") {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Z]/.test(pw)) score += 1;
  if (/[a-z]/.test(pw)) score += 1;
  if (/[0-9]/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;
  if (score <= 2) return { label: "Weak", color: "bg-rose-400", width: "w-1/3" };
  if (score <= 4) return { label: "Good", color: "bg-[#F5DF91]", width: "w-2/3" };
  return { label: "Strong", color: "bg-emerald-500", width: "w-full" };
}

export function RegisterPage() {
  const { user, register: registerAccount } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [showPw, setShowPw] = useState(false);
  const [serverError, setServerError] = useState("");

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      name: "",
      email: "",
      password: "",
      confirmPassword: "",
      acceptTerms: false,
    },
  });

  if (user) {
    return <Navigate to="/dashboard" replace />;
  }

  const pwValue = watch("password");
  const strength = passwordStrength(pwValue);

  const onSubmit = async (values) => {
    setServerError("");
    try {
      await registerAccount(values.name, values.email, values.password);
      toast.success("Account created successfully. Please sign in.");
      navigate("/login");
    } catch (err) {
      setServerError(extractErrorMessage(err, "Registration failed."));
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F5F5F5] p-4">
      <div className="w-full max-w-[440px] rounded-2xl border border-[#EBEBEB] bg-white p-8 shadow-2xs">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#171717] text-white">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[#171717] leading-tight">Create Account</h1>
            <p className="text-xs text-[#737373]">Join TrustVault as a standard user</p>
          </div>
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
            id="reg-name"
            label="Full name"
            placeholder="Alice Morgan"
            error={errors.name?.message}
            {...register("name")}
          />

          <FormInput
            id="reg-email"
            label="Work email"
            type="email"
            autoComplete="email"
            placeholder="alice@company.com"
            error={errors.email?.message}
            {...register("email")}
          />

          <div>
            <FormInput
              id="reg-password"
              label="Password"
              type={showPw ? "text" : "password"}
              autoComplete="new-password"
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
            {pwValue && (
              <div className="mt-2 space-y-1">
                <div className="h-1.5 w-full rounded-full bg-[#EFEFEF] overflow-hidden">
                  <div className={`h-full transition-all ${strength.color} ${strength.width}`} />
                </div>
                <p className="text-[11px] text-[#737373]">Password strength: {strength.label}</p>
              </div>
            )}
          </div>

          <FormInput
            id="reg-confirm"
            label="Confirm password"
            type={showPw ? "text" : "password"}
            autoComplete="new-password"
            placeholder="Re-enter password"
            error={errors.confirmPassword?.message}
            {...register("confirmPassword")}
          />

          <div className="space-y-1">
            <label className="flex items-start gap-2.5 text-xs text-[#525252] cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 h-3.5 w-3.5 accent-[#171717]"
                {...register("acceptTerms")}
              />
              <span>
                I understand all document access is authenticated and logged to the tamper-evident audit trail.
              </span>
            </label>
            {errors.acceptTerms && (
              <p className="text-xs text-rose-600">{errors.acceptTerms.message}</p>
            )}
          </div>

          <Button type="submit" disabled={isSubmitting} className="w-full py-2.5">
            <UserPlus className="w-4 h-4" />
            {isSubmitting ? "Creating account..." : "Create account"}
          </Button>
        </form>

        <p className="mt-6 text-center text-xs text-[#6B7280]">
          Already registered?{" "}
          <Link to="/login" className="font-semibold text-[#171717] hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
