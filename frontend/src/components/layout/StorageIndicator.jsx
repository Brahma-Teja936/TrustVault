import { formatBytes } from "../../utils/format";

export function StorageIndicator({ storage }) {
  const limitBytes = storage?.limit_bytes || 1024 * 1024 * 1024;
  const usedBytes = Math.max(0, storage?.used_bytes || 0);
  const remainingBytes = Math.max(0, limitBytes - usedBytes);
  const rawPct = (usedBytes / limitBytes) * 100;
  const clampedPct = Math.min(100, Math.max(0, rawPct));
  const pctDisplay = clampedPct > 0 && clampedPct < 1 ? clampedPct.toFixed(1) : Math.round(clampedPct);

  let barColor = "bg-[#2563EB]";
  let pctColor = "text-[#525252]";
  if (clampedPct >= 100) {
    barColor = "bg-rose-600";
    pctColor = "text-rose-700";
  } else if (clampedPct >= 90) {
    barColor = "bg-orange-500";
    pctColor = "text-rose-700";
  } else if (clampedPct >= 70) {
    barColor = "bg-amber-500";
    pctColor = "text-amber-800";
  }

  return (
    <div
      className="w-[172px] sm:w-[208px] text-right select-none"
      aria-label="User storage quota indicator"
      title={`${formatBytes(usedBytes)} used of 1 GB (${formatBytes(remainingBytes)} remaining)`}
    >
      <div className="flex items-center justify-between text-[10px] leading-none mb-1">
        <span className="font-semibold text-[#525252]">Storage</span>
        <span className={`font-semibold ${pctColor}`}>{pctDisplay}%</span>
      </div>

      <div
        className="h-1.5 w-full rounded-full bg-[#EBEBEB] overflow-hidden"
        role="progressbar"
        aria-valuenow={Math.round(clampedPct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          style={{ width: `${clampedPct}%` }}
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
        />
      </div>

      <p className="mt-1 text-[10px] text-[#737373] leading-tight truncate">
        {formatBytes(usedBytes)} used / 1 GB · {formatBytes(remainingBytes)} remaining
      </p>
    </div>
  );
}
