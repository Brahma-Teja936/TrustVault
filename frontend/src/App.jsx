import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import { AppLayout } from "./layouts/AppLayout";
import { ProtectedRoute } from "./routes/ProtectedRoute";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { DashboardPage } from "./pages/DashboardPage";
import { MyDocumentsPage } from "./pages/MyDocumentsPage";
import { SharedWithMePage } from "./pages/SharedWithMePage";
import { UploadDocumentPage } from "./pages/UploadDocumentPage";
import { DocumentViewerPage } from "./pages/DocumentViewerPage";
import { ShareDocumentPage } from "./pages/ShareDocumentPage";
import { ManageSharingPage } from "./pages/ManageSharingPage";
import { AuditLogsPage } from "./pages/AuditLogsPage";
import { ProfilePage } from "./pages/ProfilePage";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />

            <Route element={<ProtectedRoute />}>
              <Route element={<AppLayout />}>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/documents" element={<MyDocumentsPage />} />
                <Route path="/shared" element={<SharedWithMePage />} />
                <Route path="/upload" element={<UploadDocumentPage />} />
                <Route path="/documents/:id/view" element={<DocumentViewerPage />} />
                <Route path="/documents/:id/share" element={<ShareDocumentPage />} />
                <Route path="/documents/:id/shares" element={<ManageSharingPage />} />
                <Route path="/audit" element={<AuditLogsPage />} />
                <Route path="/profile" element={<ProfilePage />} />

                <Route element={<ProtectedRoute requireAdmin />}>
                  <Route path="/admin" element={<AdminDashboardPage />} />
                </Route>
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
