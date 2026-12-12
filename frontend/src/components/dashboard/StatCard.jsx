import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { useTheme } from "../../context/ThemeContext";

const DARK_STAT_THEME = {
  "#f6b39f": { bg: "#2C1D1B", border: "#4A2E2A", iconBg: "rgba(246, 179, 159, 0.14)" },
  "#f5df91": { bg: "#2A2413", border: "#473D1E", iconBg: "rgba(245, 223, 145, 0.14)" },
  "#f1c5d8": { bg: "#2B1B24", border: "#472B3B", iconBg: "rgba(241, 197, 216, 0.14)" },
  "#b6d4ef": { bg: "#162336", border: "#243A57", iconBg: "rgba(182, 212, 239, 0.14)" },
};

export function StatCard({ label, count, subtitle, icon: Icon, bgHex, to }) {
  const { isDark } = useTheme();
  const normalizedHex = typeof bgHex === "string" ? bgHex.toLowerCase() : "";
  const darkPalette = DARK_STAT_THEME[normalizedHex] || {
    bg: "#1B1F2A",
    border: "#292E3A",
    iconBg: "rgba(255, 255, 255, 0.08)",
  };

  const card = (
    <motion.div
      whileHover={{ y: -2 }}
      transition={{ duration: 0.16 }}
      style={{
        backgroundColor: isDark ? darkPalette.bg : bgHex,
        borderColor: isDark ? darkPalette.border : "transparent",
      }}
      className="rounded-2xl p-4 border flex flex-col justify-between min-h-[112px] transition-shadow hover:shadow-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <div
          style={{ backgroundColor: isDark ? darkPalette.iconBg : "rgba(0, 0, 0, 0.05)" }}
          className="flex h-6 w-6 items-center justify-center rounded-md"
        >
          {Icon && (
            <Icon
              className={`w-3.5 h-3.5 ${isDark ? "text-[#CBD2DE]" : "text-[#171717]"}`}
              strokeWidth={2}
            />
          )}
        </div>
        <span
          className={`text-[10px] font-semibold uppercase tracking-[0.06em] ${
            isDark ? "text-[#CBD2DE]" : "text-[#171717]/70"
          }`}
        >
          {label}
        </span>
      </div>

      <div className="mt-3">
        <p
          className={`text-[26px] font-semibold leading-none tracking-tight ${
            isDark ? "text-[#F0F2F6]" : "text-[#171717]"
          }`}
        >
          {count}
        </p>
        <p className={`mt-1.5 text-[11px] truncate ${isDark ? "text-[#A1AAB8]" : "text-[#171717]/75"}`}>
          {subtitle}
        </p>
      </div>
    </motion.div>
  );

  return to ? <Link to={to}>{card}</Link> : card;
}
