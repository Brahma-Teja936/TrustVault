import { Search } from "lucide-react";

export function SearchFilterBar({
  searchValue,
  onSearchChange,
  searchPlaceholder = "Search...",
  filters = [],
  rightSlot,
}) {
  return (
    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-xl border border-[#EBEBEB] bg-white p-3.5">
      <div className="relative flex-1 min-w-[200px]">
        <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="search"
          value={searchValue}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={searchPlaceholder}
          className="w-full rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] pl-9 pr-3.5 py-2 text-sm text-[#171717] placeholder:text-[#9CA3AF] focus:bg-white focus:border-[#171717] focus:outline-none"
        />
      </div>

      {(filters.length > 0 || rightSlot) && (
        <div className="flex flex-wrap items-center gap-2.5">
          {filters.map((f) => (
            <select
              key={f.key}
              aria-label={f.label}
              value={f.value}
              onChange={(e) => f.onChange(e.target.value)}
              className="rounded-lg border border-[#E5E5E5] bg-white px-3 py-2 text-xs font-medium text-[#171717] focus:border-[#171717] focus:outline-none"
            >
              {f.options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          ))}
          {rightSlot}
        </div>
      )}
    </div>
  );
}
