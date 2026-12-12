import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { buildLoginRedirectUrl } from "../services/apiClient";

export function ProtectedRoute({ requireAdmin = false, requireSuperAdmin = false }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F5F5F5] p-8 max-w-5xl mx-auto">
        <LoadingSkeleton rows={4} />
      </div>
    );
  }

  if (!user) {
    const target = buildLoginRedirectUrl(location.pathname, location.search);
    return <Navigate to={target} replace state={{ from: location }} />;
  }

  if (requireSuperAdmin) {
    if (user.role !== "super_admin") {
      return <Navigate to="/unauthorized" replace />;
    }
    return <Outlet />;
  }

  if (requireAdmin) {
    if (user.role !== "ADMIN" && user.role !== "super_admin") {
      return <Navigate to="/unauthorized" replace />;
    }
    return <Outlet />;
  }

  if (
    user.role === "super_admin" &&
    !location.pathname.startsWith("/super-admin") &&
    location.pathname !== "/unauthorized"
  ) {
    return <Navigate to="/super-admin" replace />;
  }

  return <Outlet />;
}
