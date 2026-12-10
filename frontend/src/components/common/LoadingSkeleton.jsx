export function LoadingSkeleton({ rows = 4 }) {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Loading content">
      <div className="h-8 w-56 rounded-lg bg-[#EAEAEA]" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-28 rounded-2xl bg-[#EFEFEF]" />
        ))}
      </div>
      <div className="rounded-2xl border border-[#EBEBEB] bg-white p-5 space-y-3">
        {Array.from({ length: rows }).map((_, idx) => (
          <div key={idx} className="h-11 rounded-xl bg-[#F4F4F4]" />
        ))}
      </div>
    </div>
  );
}
