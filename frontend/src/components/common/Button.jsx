export function Button({
  children,
  variant = "primary",
  size = "md",
  type = "button",
  className = "",
  disabled = false,
  ...props
}) {
  const variants = {
    primary: "bg-[#171717] text-white hover:bg-[#2E2E2E] border border-transparent",
    soft: "bg-[#EFEFEF] text-[#171717] hover:bg-[#E5E5E5] border border-transparent",
    outline: "bg-white text-[#171717] hover:bg-[#F7F7F7] border border-[#E2E2E2]",
    danger: "bg-rose-600 text-white hover:bg-rose-700 border border-transparent",
    dangerSoft: "bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200",
    ghost: "bg-transparent text-[#525252] hover:bg-[#F3F3F3] hover:text-[#171717] border border-transparent",
  };

  const sizes = {
    sm: "px-3 py-1.5 text-xs",
    md: "px-4 py-2 text-sm",
    lg: "px-5 py-2.5 text-sm",
  };

  return (
    <button
      type={type}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
        variants[variant] || variants.primary
      } ${sizes[size] || sizes.md} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
