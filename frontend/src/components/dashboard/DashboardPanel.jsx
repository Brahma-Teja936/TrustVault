import { Link } from "react-router-dom";

export function DashboardPanel({
  title,
  count,
  icon: Icon,
  bgHex = "#F0F6FB",
  borderClass = "border-transparent",
  viewAllTo,
  viewAllLabel = "View all",
  children,
}) {
  return (
    <section
      style={{ backgroundColor: bgHex }}
      className={`rounded-2xl p-4 border ${borderClass} flex flex-col`}
    >
      <div className="flex items-center justify-between gap-2 px-1 pb-3">
        <div className="flex items-center gap-2">
          {Icon && <Icon className="w-4 h-4 text-[#171717]/80" strokeWidth={1.85} />}
          <h2 className="text-[13px] font-semibold text-[#171717]">{title}</h2>
          {count !== undefined && (
            <span className="inline-flex items-center justify-center rounded-md bg-white/80 px-1.5 py-0.5 text-[11px] font-semibold text-[#525252]">
              {count}
            </span>
          )}
        </div>

        {viewAllTo && (
          <Link
            to={viewAllTo}
            className="text-xs font-medium text-[#525252] hover:text-[#171717] transition-colors"
          >
            {viewAllLabel}
          </Link>
        )}
      </div>

      <div className="space-y-2">{children}</div>
    </section>
  );
}
