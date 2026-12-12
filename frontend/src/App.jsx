import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import { ToastProvider } from "./context/ToastContext";
import { AppLayout } from "./components/layout/AppLayout";
import { ProtectedRoute } from "./routes/ProtectedRoute";
import { LoginPage } from "./pages/auth/LoginPage";
import { RegisterPage } from "./pages/auth/RegisterPage";
import { ForgotPasswordPage } from "./pages/auth/ForgotPasswordPage";
import { ResetPasswordPage } from "./pages/auth/ResetPasswordPage";
import { Dashboard } from "./pages/Dashboard";
import { MyDocuments } from "./pages/MyDocuments";
import { Favourites } from "./pages/Favourites";
import { SharedWithMe } from "./pages/SharedWithMe";
import { SharedByMe } from "./pages/SharedByMe";
import { UploadDocument } from "./pages/UploadDocument";
import { DeletedDocuments } from "./pages/DeletedDocuments";
import { DocumentDetails } from "./pages/DocumentDetails";
import { ManageSharing } from "./pages/ManageSharing";
import { AuditLogs } from "./pages/AuditLogs";
import { Notifications } from "./pages/Notifications";
import { Profile } from "./pages/Profile";
import { Settings } from "./pages/Settings";
import { AccessDenied } from "./pages/AccessDenied";
import { NotFound } from "./pages/NotFound";
import { AdminDashboard } from "./pages/AdminDashboard";

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <ThemeProvider>
            <Routes>
            {/* Public Auth Pages (Pages 1–4) */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />

            {/* Authenticated Workspace Pages (Pages 5–16) */}
            <Route element={<ProtectedRoute />}>
              <Route element={<AppLayout />}>
                <Route path="/" element={<Navigate to="/dashboard" replace />} />
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/documents" element={<MyDocuments />} />
                <Route path="/favourites" element={<Favourites />} />
                <Route path="/shared-with-me" element={<SharedWithMe />} />
                <Route path="/shared-by-me" element={<SharedByMe />} />
                <Route path="/upload" element={<UploadDocument />} />
                <Route path="/deleted-documents" element={<DeletedDocuments />} />
                <Route path="/documents/:id" element={<DocumentDetails />} />
                <Route path="/documents/:id/sharing" element={<ManageSharing />} />
                <Route path="/audit-logs" element={<AuditLogs />} />
                <Route path="/notifications" element={<Notifications />} />
                <Route path="/profile" element={<Profile />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="/unauthorized" element={<AccessDenied />} />

                {/* Legacy route aliases */}
                <Route path="/shared" element={<Navigate to="/shared-with-me" replace />} />
                <Route path="/audit" element={<Navigate to="/audit-logs" replace />} />
                <Route path="/documents/:id/view" element={<DocumentDetails />} />
                <Route path="/documents/:id/share" element={<ManageSharing />} />
                <Route path="/documents/:id/shares" element={<ManageSharing />} />

                <Route element={<ProtectedRoute requireAdmin />}>
                  <Route path="/admin" element={<AdminDashboard />} />
                </Route>
              </Route>
            </Route>

            {/* 404 Fallback (Page 16) */}
            <Route path="*" element={<NotFound />} />
          </Routes>
          </ThemeProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
