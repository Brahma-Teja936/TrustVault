import { StatCard } from "../../components/dashboard/StatCard";

const TONE_BG = {
  blue: "#B6D4EF",
  amber: "#F5DF91",
  rose: "#F6B39F",
  pink: "#F1C5D8",
};

export function SuperAdminKpiCard({ label, value, hint = "", icon, tone = "blue", to }) {
  return (
    <StatCard
      label={label}
      count={value}
      subtitle={hint}
      icon={icon}
      bgHex={TONE_BG[tone] || TONE_BG.blue}
      to={to}
    />
  );
}
