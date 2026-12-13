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
import { SuperAdminForgotPasswordPage } from "./pages/auth/SuperAdminForgotPasswordPage";
import { Dashboard } from "./pages/Dashboard";
import { MyDocuments } from "./pages/MyDocuments";
import { Favourites } from "./pages/Favourites";
import { SharedWithMe } from "./pages/SharedWithMe";
import { SharedByMe } from "./pages/SharedByMe";
import { UploadDocument } from "./pages/UploadDocument";
import { DeletedDocuments } from "./pages/DeletedDocuments";
import { ArchivePage } from "./pages/Archive";
import { DocumentDetails } from "./pages/DocumentDetails";
import { ManageSharing } from "./pages/ManageSharing";
import { AuditLogs } from "./pages/AuditLogs";
import { Notifications } from "./pages/Notifications";
import { Profile } from "./pages/Profile";
import { Settings } from "./pages/Settings";
import { AccessDenied } from "./pages/AccessDenied";
import { NotFound } from "./pages/NotFound";
import { AdminDashboard } from "./pages/AdminDashboard";
import { AdminSpamReports } from "./pages/AdminSpamReports";
import { Spam } from "./pages/Spam";
import { SuperAdminLayout } from "./components/layout/SuperAdminLayout";
import { SuperAdminDashboard, SuperAdminAnalytics } from "./pages/superadmin/OverviewSections";
import {
  SuperAdminUsers,
  SuperAdminAccountStatus,
  SuperAdminRecovery,
  SuperAdminDeletedRetention,
} from "./pages/superadmin/UserGovernanceSections";
import {
  SuperAdminDocStats,
  SuperAdminSharingOverview,
  SuperAdminReports,
} from "./pages/superadmin/DocumentGovernanceSections";
import {
  SuperAdminSecurityMonitoring,
  SuperAdminIncidents,
  SuperAdminAuditLogs,
  SuperAdminActivityHistory,
  SuperAdminSecurityPolicy,
} from "./pages/superadmin/SecurityAuditSections";
import {
  SuperAdminSystemHealth,
  SuperAdminPerformance,
  SuperAdminBackups,
  SuperAdminNotifications,
  SuperAdminSettings,
  SuperAdminProfile,
} from "./pages/superadmin/SystemAdminSections";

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
            <Route path="/super-admin/forgot-password" element={<SuperAdminForgotPasswordPage />} />
            <Route path="/super-admin/reset-password" element={<Navigate to="/super-admin/forgot-password" replace />} />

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
                <Route path="/archive" element={<ArchivePage />} />
                <Route path="/deleted-documents" element={<DeletedDocuments />} />
                <Route path="/bin" element={<DeletedDocuments />} />
                <Route path="/spam" element={<Spam />} />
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
                  <Route path="/admin/spam-reports" element={<AdminSpamReports />} />
                </Route>
              </Route>
            </Route>

            {/* Super Admin Dedicated Governance Console (20 Sections) */}
            <Route element={<ProtectedRoute requireSuperAdmin />}>
              <Route element={<SuperAdminLayout />}>
                <Route path="/super-admin" element={<SuperAdminDashboard />} />
                <Route path="/super-admin/analytics" element={<SuperAdminAnalytics />} />
                <Route path="/super-admin/users" element={<SuperAdminUsers />} />
                <Route path="/super-admin/account-status" element={<SuperAdminAccountStatus />} />
                <Route path="/super-admin/recovery" element={<SuperAdminRecovery />} />
                <Route path="/super-admin/documents" element={<SuperAdminDocStats />} />
                <Route path="/super-admin/sharing" element={<SuperAdminSharingOverview />} />
                <Route path="/super-admin/reports" element={<SuperAdminReports />} />
                <Route path="/super-admin/deleted-retention" element={<SuperAdminDeletedRetention />} />
                <Route path="/super-admin/security" element={<SuperAdminSecurityMonitoring />} />
                <Route path="/super-admin/incidents" element={<SuperAdminIncidents />} />
                <Route path="/super-admin/audit-logs" element={<SuperAdminAuditLogs />} />
                <Route path="/super-admin/activity" element={<SuperAdminActivityHistory />} />
                <Route path="/super-admin/policies" element={<SuperAdminSecurityPolicy />} />
                <Route path="/super-admin/health" element={<SuperAdminSystemHealth />} />
                <Route path="/super-admin/performance" element={<SuperAdminPerformance />} />
                <Route path="/super-admin/backups" element={<SuperAdminBackups />} />
                <Route path="/super-admin/notifications" element={<SuperAdminNotifications />} />
                <Route path="/super-admin/settings" element={<SuperAdminSettings />} />
                <Route path="/super-admin/profile" element={<SuperAdminProfile />} />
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
