import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { buildLoginRedirectUrl } from "../services/apiClient";

export function ProtectedRoute({ requireAdmin = false }) {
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

  if (requireAdmin && user.role !== "ADMIN") {
    return <Navigate to="/unauthorized" replace />;
  }

  return <Outlet />;
}
