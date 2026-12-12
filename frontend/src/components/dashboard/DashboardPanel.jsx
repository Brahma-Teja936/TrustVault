import { Link } from "react-router-dom";
import { useTheme } from "../../context/ThemeContext";

const DARK_PANEL_THEME = {
  "#f0f6fb": { bg: "#152132", border: "#243752" },
  "#fff2f0": { bg: "#281920", border: "#452A34" },
  "#fbf8e9": { bg: "#262014", border: "#423721" },
  "#ffffff": { bg: "#151821", border: "#292E3A" },
};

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
  const { isDark } = useTheme();
  const normalizedHex = typeof bgHex === "string" ? bgHex.toLowerCase() : "";
  const darkPalette = DARK_PANEL_THEME[normalizedHex] || {
    bg: "#151821",
    border: "#292E3A",
  };

  return (
    <section
      style={{
        backgroundColor: isDark ? darkPalette.bg : bgHex,
        borderColor: isDark ? darkPalette.border : undefined,
      }}
      className={`rounded-2xl p-4 border ${isDark ? "" : borderClass} flex flex-col`}
    >
      <div className="flex items-center justify-between gap-2 px-1 pb-3">
        <div className="flex items-center gap-2">
          {Icon && (
            <Icon
              className={`w-4 h-4 ${isDark ? "text-[#CBD2DE]" : "text-[#171717]/80"}`}
              strokeWidth={1.85}
            />
          )}
          <h2 className={`text-[13px] font-semibold ${isDark ? "text-[#CBD2DE]" : "text-[#171717]"}`}>
            {title}
          </h2>
          {count !== undefined && (
            <span
              className={`inline-flex items-center justify-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                isDark
                  ? "bg-white/[0.08] text-[#B0B8C5] border border-white/[0.06]"
                  : "bg-white/80 text-[#525252]"
              }`}
            >
              {count}
            </span>
          )}
        </div>

        {viewAllTo && (
          <Link
            to={viewAllTo}
            className={`text-xs font-medium transition-colors ${
              isDark
                ? "text-[#B0B8C5] hover:text-[#E2E6ED]"
                : "text-[#525252] hover:text-[#171717]"
            }`}
          >
            {viewAllLabel}
          </Link>
        )}
      </div>

      <div className="space-y-2">{children}</div>
    </section>
  );
}
