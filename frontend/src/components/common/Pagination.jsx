import { ChevronLeft, ChevronRight } from "lucide-react";

export function Pagination({ page, totalPages, totalItems, pageSize, onPageChange }) {
  if (totalPages <= 1) return null;

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, totalItems);

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 border-t border-[#EBEBEB] bg-white text-xs text-[#6B7280]">
      <p>
        Showing <span className="font-medium text-[#171717]">{start}</span> to{" "}
        <span className="font-medium text-[#171717]">{end}</span> of{" "}
        <span className="font-medium text-[#171717]">{totalItems}</span> results
      </p>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex items-center gap-1 rounded-lg border border-[#E2E2E2] bg-white px-2.5 py-1.5 font-medium text-[#171717] hover:bg-[#F5F5F5] disabled:opacity-40 cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Prev
        </button>
        <span className="px-2 font-medium text-[#171717]">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex items-center gap-1 rounded-lg border border-[#E2E2E2] bg-white px-2.5 py-1.5 font-medium text-[#171717] hover:bg-[#F5F5F5] disabled:opacity-40 cursor-pointer"
        >
          Next
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
