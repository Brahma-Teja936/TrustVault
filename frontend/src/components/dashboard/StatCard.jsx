import { motion } from "framer-motion";
import { Link } from "react-router-dom";

export function StatCard({ label, count, subtitle, icon: Icon, bgHex, to }) {
  const card = (
    <motion.div
      whileHover={{ y: -2 }}
      transition={{ duration: 0.16 }}
      style={{ backgroundColor: bgHex }}
      className="rounded-2xl p-4 flex flex-col justify-between min-h-[112px] text-[#171717] transition-shadow hover:shadow-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex h-6 w-6 items-center justify-center rounded-md bg-black/5">
          {Icon && <Icon className="w-3.5 h-3.5 text-[#171717]" strokeWidth={2} />}
        </div>
        <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#171717]/70">
          {label}
        </span>
      </div>

      <div className="mt-3">
        <p className="text-[26px] font-semibold leading-none tracking-tight">{count}</p>
        <p className="mt-1.5 text-[11px] text-[#171717]/75 truncate">{subtitle}</p>
      </div>
    </motion.div>
  );

  return to ? <Link to={to}>{card}</Link> : card;
}
