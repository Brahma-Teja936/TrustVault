export function Tabs({ tabs, activeTab, onChange }) {
  return (
    <div className="border-b border-[#E5E5E5] flex items-center gap-6 overflow-x-auto" role="tablist">
      {tabs.map((tab) => {
        const isActive = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`pb-3 text-sm font-medium whitespace-nowrap transition-colors border-b-2 -mb-px cursor-pointer ${
              isActive
                ? "border-[#2563EB] text-[#2563EB]"
                : "border-transparent text-[#525252] hover:text-[#171717]"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
