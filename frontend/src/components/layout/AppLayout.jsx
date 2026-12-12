import { useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { GlobalHeader } from "./GlobalHeader";

export function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const isDashboard = location.pathname === "/dashboard" || location.pathname === "/";
  const isSettings = location.pathname === "/settings";

  return (
    <div className="min-h-screen flex bg-[#F5F5F5]">
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:block shrink-0">
        <div className="sticky top-0 h-screen">
          <Sidebar />
        </div>
      </aside>

      {/* Mobile / Tablet Slide-out Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/35"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-50 h-full">
            <Sidebar onCloseMobile={() => setMobileOpen(false)} />
          </div>
        </div>
      )}

      {/* Main Content Canvas */}
      <div
        className={`flex-1 flex flex-col min-w-0 ${
          isDashboard || isSettings ? "bg-white" : "bg-[#F5F5F5]"
        }`}
      >
        <GlobalHeader onOpenMobile={() => setMobileOpen(true)} />
        <main
          className={
            isSettings
              ? "flex-1 w-full min-w-0"
              : "flex-1 px-4 py-6 sm:px-8 sm:py-8 max-w-6xl w-full mx-auto"
          }
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
