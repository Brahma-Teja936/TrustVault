export function Avatar({ name = "User", src = "", size = "md", className = "" }) {
  const initials = (name || "U")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("");

  const sizeClasses =
    size === "xs"
      ? "h-6 w-6 text-[10px]"
      : size === "sm"
      ? "h-8 w-8 text-xs"
      : size === "lg"
      ? "h-12 w-12 text-sm"
      : "h-9 w-9 text-xs";

  if (src) {
    return (
      <img
        src={src}
        alt={name}
        className={`${sizeClasses} rounded-full object-cover border border-[#E5E5E5] shrink-0 ${className}`}
      />
    );
  }

  return (
    <div
      className={`${sizeClasses} flex items-center justify-center rounded-full bg-[#F2F2F2] text-[#171717] font-semibold border border-[#E5E5E5] shrink-0 ${className}`}
      aria-hidden="true"
    >
      {initials || "U"}
    </div>
  );
}
