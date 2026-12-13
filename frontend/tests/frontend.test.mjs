import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildLoginRedirectUrl,
  shouldHandleGlobal401,
} from "../src/services/apiClient.js";
import { extractErrorMessage } from "../src/utils/format.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..", "..");

test("AuditLogs.jsx action filter options exactly match backend AUDIT_ACTIONS", () => {
  const auditServicePy = fs.readFileSync(
    path.join(rootDir, "backend", "app", "services", "audit_service.py"),
    "utf8"
  );
  const actionsBlock = auditServicePy.match(/AUDIT_ACTIONS\s*=\s*frozenset\(\s*\{([\s\S]*?)\}\s*\)/);
  assert.ok(actionsBlock, "Could not locate AUDIT_ACTIONS in audit_service.py");
  const backendActions = new Set(
    Array.from(actionsBlock[1].matchAll(/"([A-Z0-9_]+)"/g)).map((m) => m[1])
  );

  const auditLogsJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "AuditLogs.jsx"),
    "utf8"
  );
  const actionSection = auditLogsJsx.match(/key:\s*"action"[\s\S]*?options:\s*\[([\s\S]*?)\]/);
  assert.ok(actionSection, "Could not locate action filter options in AuditLogs.jsx");

  const frontendValues = Array.from(actionSection[1].matchAll(/value:\s*"([A-Z0-9_]+)"/g))
    .map((m) => m[1])
    .filter((v) => v !== "ALL");

  assert.ok(frontendValues.length >= 25, "Expected full set of action filters");
  for (const val of frontendValues) {
    assert.ok(backendActions.has(val), `Frontend filter action '${val}' is not in backend AUDIT_ACTIONS`);
  }
  for (const backendAction of backendActions) {
    assert.ok(
      frontendValues.includes(backendAction),
      `Backend action '${backendAction}' is missing from AuditLogs.jsx filter dropdown`
    );
  }
});

test("Frontend src contains no outdated Amazon S3 storage references", () => {
  const srcDir = path.join(rootDir, "frontend", "src");
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|jsx|css)$/i.test(entry.name)) files.push(full);
    }
  }
  walk(srcDir);

  const s3Regex = /\b(amazon\s*s3|aws\s*s3|s3)\b/i;
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    assert.equal(
      s3Regex.test(content),
      false,
      `Found outdated S3 reference in ${path.relative(rootDir, file)}`
    );
  }
});

test("notificationService uses backend /api/notifications and never sessionStorage or /api/audit", () => {
  const notifJs = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "services", "notificationService.js"),
    "utf8"
  );
  assert.match(notifJs, /\/api\/notifications/);
  assert.match(notifJs, /\/unread/);
  assert.match(notifJs, /\/read-all/);
  assert.match(notifJs, /\/bulk-delete/);
  assert.equal(/sessionStorage/.test(notifJs), false);
  assert.equal(/\/api\/audit/.test(notifJs), false);
});

test("ManageSharing.jsx provides both desktop table and responsive mobile cards", () => {
  const manageJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "ManageSharing.jsx"),
    "utf8"
  );
  assert.match(manageJsx, /hidden md:block/);
  assert.match(manageJsx, /md:hidden/);
  assert.match(manageJsx, /break-all/);
});

test("Global 401 session handler ignores auth/recovery flows and preserves safe next path", () => {
  assert.equal(shouldHandleGlobal401("/api/documents", "/documents"), true);
  assert.equal(shouldHandleGlobal401("/api/notifications", "/notifications"), true);
  assert.equal(shouldHandleGlobal401("/api/auth/login", "/login"), false);
  assert.equal(shouldHandleGlobal401("/api/auth/register", "/register"), false);
  assert.equal(shouldHandleGlobal401("/api/auth/me", "/dashboard"), false);
  assert.equal(shouldHandleGlobal401("/api/auth/forgot-password", "/forgot-password"), false);
  assert.equal(shouldHandleGlobal401("/api/auth/forgot-password/verify", "/forgot-password"), false);
  assert.equal(shouldHandleGlobal401("/api/auth/reset-password", "/forgot-password"), false);
  assert.equal(shouldHandleGlobal401("/api/documents", "/login"), false);

  assert.equal(buildLoginRedirectUrl("/documents", "?tab=shared"), "/login?next=%2Fdocuments%3Ftab%3Dshared");
  assert.equal(buildLoginRedirectUrl("/login", ""), "/login");
  assert.equal(buildLoginRedirectUrl("//evil.com", ""), "/login");
});

test("Sidebar removes three-dot menu while preserving username and profile button", () => {
  const sidebarJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "layout", "Sidebar.jsx"),
    "utf8"
  );
  assert.equal(/MoreHorizontal|DropdownMenu/.test(sidebarJsx), false);
  assert.match(sidebarJsx, /navigate\("\/profile"\)/);
  assert.match(sidebarJsx, /user\?\.full_name \|\| user\?\.name \|\| user\?\.email/);
});

test("Profile Security renders PasswordManagementSection before SecurityQuestionsPanel using shared popup", () => {
  const profileJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "Profile.jsx"),
    "utf8"
  );
  const pmIdx = profileJsx.indexOf("<PasswordManagementSection");
  const sqIdx = profileJsx.indexOf("<SecurityQuestionsPanel");
  assert.ok(pmIdx !== -1 && sqIdx !== -1 && pmIdx < sqIdx);
  assert.equal(profileJsx.includes("<ChangePasswordPanel"), false);

  const pmJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "security", "PasswordManagementSection.jsx"),
    "utf8"
  );
  const updIdx = pmJsx.indexOf("Update Password");
  const fgtIdx = pmJsx.indexOf("Forgot Password");
  assert.ok(updIdx !== -1 && fgtIdx !== -1 && updIdx < fgtIdx);
  assert.match(pmJsx, /<PasswordWorkflowModal/);

  const modalJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "security", "PasswordWorkflowModal.jsx"),
    "utf8"
  );
  assert.match(modalJsx, /Your password has been updated successfully\./);
  assert.match(modalJsx, /Your password has been reset successfully\. Please sign in using your new password\./);
  assert.match(modalJsx, /Are you sure you want to cancel password recovery\? Your progress will be discarded\./);
  assert.match(modalJsx, /Continue Recovery/);
  assert.match(modalJsx, /Discard Recovery/);
  assert.match(modalJsx, /cancelForgotPasswordRecovery/);
});

test("Obsolete ChangePasswordPanel.jsx is removed (L-01) and Settings delete uses challenge flow (H-03)", () => {
  const obsoletePath = path.join(
    rootDir,
    "frontend",
    "src",
    "components",
    "security",
    "ChangePasswordPanel.jsx"
  );
  assert.equal(fs.existsSync(obsoletePath), false);

  const settingsJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "Settings.jsx"),
    "utf8"
  );
  assert.match(settingsJsx, /initiateDeleteChallenge/);
  assert.match(settingsJsx, /cancelDeleteChallenge/);
  assert.match(settingsJsx, /verification_method === "security_questions"/);
  assert.match(settingsJsx, /confirm_deletion:\s*true/);
});

test("LoginPage renders compact right-side panel with 5 concise features and Recover Deleted Account modal", () => {
  const assetPath = path.join(
    rootDir,
    "frontend",
    "src",
    "assets",
    "trustvault-login-security.jpg"
  );
  assert.equal(fs.existsSync(assetPath), true);

  const loginJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "auth", "LoginPage.jsx"),
    "utf8"
  );
  assert.match(loginJsx, /lg:grid-cols-\[minmax\(0,68fr\)_minmax\(0,32fr\)\]/);
  assert.match(loginJsx, /lg:h-screen/);
  assert.match(loginJsx, /rounded-none/);
  assert.match(loginJsx, /Your Documents\. Your Control\./);
  assert.match(loginJsx, /Secure Document Storage/);
  assert.match(loginJsx, /Controlled File Sharing/);
  assert.match(loginJsx, /Permission-Based Access/);
  assert.match(loginJsx, /Instant Access Revocation/);
  assert.match(loginJsx, /Tamper-Evident Audit Trail/);
  assert.match(loginJsx, /Built for Privacy\. Designed for Security\./);
  assert.match(loginJsx, /Recover Deleted Account/);
  assert.match(loginJsx, /<AccountRecoveryModal/);

  const recModalJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "security", "AccountRecoveryModal.jsx"),
    "utf8"
  );
  assert.match(recModalJsx, /Recover Your Account/);
  assert.match(recModalJsx, /Verify Your Previous Password/);
  assert.match(recModalJsx, /Verify Your Identity/);
  assert.match(recModalJsx, /Secure Your Account Before Recovery/);
  assert.match(recModalJsx, /Security Questions Added Successfully/);
  assert.match(recModalJsx, /Account Recovery Successful/);
  assert.match(recModalJsx, /Go to Login/);
});

test("Settings renders full-width Search, light Profile Card, 5 even tabs, and zero right-side panel", () => {
  const layoutJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "layout", "AppLayout.jsx"),
    "utf8"
  );
  assert.match(layoutJsx, /isSettings/);

  const settingsJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "Settings.jsx"),
    "utf8"
  );
  assert.match(settingsJsx, /Search settings\.\.\./);
  assert.match(settingsJsx, /tv-profile-banner-card/);
  assert.match(settingsJsx, /bg-white text-\[\#171717\]/);
  assert.equal(/bg-\[#000000\]|tv-profile-black-card/.test(settingsJsx), false);
  assert.match(settingsJsx, /Active Account/);
  assert.match(settingsJsx, /Member since/);
  assert.match(settingsJsx, /md:grid-cols-5/);
  assert.match(settingsJsx, /useTheme\(\)/);
  assert.match(settingsJsx, /Basic Settings/);
  assert.match(settingsJsx, /Update Profile/);
  assert.match(settingsJsx, /AnimatePresence/);
  assert.equal(/ACCOUNT OVERVIEW|PROFILE CHECKLIST|Edit Profile/.test(settingsJsx), false);
});

test("Global ThemeProvider resolves Light/Dark/System without flash and syncs backend profile", async () => {
  const { normalizeThemePreference, resolveEffectiveTheme } = await import(
    "../src/utils/theme.js"
  );
  assert.equal(normalizeThemePreference("dark"), "Dark");
  assert.equal(normalizeThemePreference("SYSTEM"), "System");
  assert.equal(normalizeThemePreference("invalid"), "Light");

  assert.equal(resolveEffectiveTheme("Light", true), "light");
  assert.equal(resolveEffectiveTheme("Dark", false), "dark");
  assert.equal(resolveEffectiveTheme("System", true), "dark");
  assert.equal(resolveEffectiveTheme("System", false), "light");

  const indexHtml = fs.readFileSync(path.join(rootDir, "frontend", "index.html"), "utf8");
  assert.match(indexHtml, /localStorage\.getItem\("tv_theme"\)/);

  const appJsx = fs.readFileSync(path.join(rootDir, "frontend", "src", "App.jsx"), "utf8");
  assert.match(appJsx, /<ThemeProvider>/);
});

test("GlobalHeader provides persistent NotificationDropdown, ProfileDropdown, ProfileModal, EditModal, and Logout ConfirmDialog", () => {
  const layoutJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "layout", "AppLayout.jsx"),
    "utf8"
  );
  assert.match(layoutJsx, /<GlobalHeader/);

  const headerJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "layout", "GlobalHeader.jsx"),
    "utf8"
  );
  assert.match(headerJsx, /<NotificationDropdown/);
  assert.match(headerJsx, /<ProfileDropdown/);
  assert.match(headerJsx, /<ProfileInformationModal/);
  assert.match(headerJsx, /<EditProfileModal/);
  assert.match(headerJsx, /Are you sure you want to sign out\?/);

  const dropdownJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "layout", "ProfileDropdown.jsx"),
    "utf8"
  );
  assert.match(dropdownJsx, /My Profile/);
  assert.match(dropdownJsx, /Notifications/);
  assert.match(dropdownJsx, /Settings/);
  assert.match(dropdownJsx, /Sign Out/);

  const profileModalJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "profile", "ProfileInformationModal.jsx"),
    "utf8"
  );
  assert.match(profileModalJsx, /Member since/);
  assert.match(profileModalJsx, /Account Type:/);
  assert.match(profileModalJsx, /Edit Profile/);
  assert.equal(/password_hash|csrf_token/.test(profileModalJsx), false);
});

test("Dashboard removes Sign Out button cleanly and adapts coloured cards/panels for Dark Mode", () => {
  const dashboardJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "Dashboard.jsx"),
    "utf8"
  );
  assert.match(dashboardJsx, /Welcome back, \{displayName\}/);
  assert.match(dashboardJsx, /Quick Upload Document/);
  assert.equal(/Sign Out|Signing Out\.\.\./.test(dashboardJsx), false);

  const statCardJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "dashboard", "StatCard.jsx"),
    "utf8"
  );
  assert.match(statCardJsx, /useTheme/);
  assert.match(statCardJsx, /#CBD2DE/);
  assert.match(statCardJsx, /#F0F2F6/);
  assert.match(statCardJsx, /#A1AAB8/);

  const panelJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "dashboard", "DashboardPanel.jsx"),
    "utf8"
  );
  assert.match(panelJsx, /useTheme/);
  assert.match(panelJsx, /#CBD2DE/);
  assert.match(panelJsx, /#B0B8C5/);

  const tokensCss = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "styles", "tokens.css"),
    "utf8"
  );
  assert.match(tokensCss, /--tv-text-primary:\s*#e2e6ed/i);
  assert.match(tokensCss, /--tv-text-secondary:\s*#b0b8c5/i);
  assert.match(tokensCss, /--tv-text-muted:\s*#8993a3/i);
});

test("Spam management, SharedWithMe actions, Admin Spam & Reports, and My Documents search UI contracts", () => {
  const sidebarJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "layout", "Sidebar.jsx"),
    "utf8"
  );
  assert.match(sidebarJsx, /to:\s*"\/spam",\s*label:\s*"Spam"/);
  assert.match(sidebarJsx, /to="\/admin\/spam-reports"/);
  assert.match(sidebarJsx, /Spam &amp; Reports/);

  const sharedWithMeJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "SharedWithMe.jsx"),
    "utf8"
  );
  assert.match(sharedWithMeJsx, /<DropdownMenu/);
  assert.match(sharedWithMeJsx, /Report as Spam/);
  assert.match(sharedWithMeJsx, /Report User/);
  assert.match(sharedWithMeJsx, /Block User/);

  const spamJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "Spam.jsx"),
    "utf8"
  );
  assert.match(spamJsx, /Restore from Spam/);
  assert.match(spamJsx, /Remove from Spam/);
  assert.match(spamJsx, /Search spam/);

  const adminSpamJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "AdminSpamReports.jsx"),
    "utf8"
  );
  assert.match(adminSpamJsx, /Spam & Reports/);
  assert.match(adminSpamJsx, /Mark as Reviewed/);
  assert.match(adminSpamJsx, /Dismiss Report/);
  assert.match(adminSpamJsx, /Suspend Account/);

  const myDocsJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "MyDocuments.jsx"),
    "utf8"
  );
  assert.match(myDocsJsx, /Search documents by name, type or keyword\.\.\./);
  assert.match(myDocsJsx, /Word Documents/);
  assert.match(myDocsJsx, /Excel Documents/);
  assert.match(myDocsJsx, /Custom Date Range/);
  assert.match(myDocsJsx, /File Size: Largest First/);
  assert.match(myDocsJsx, /File Size: Smallest First/);
  assert.match(myDocsJsx, /documentService\.searchMine/);
});

test("Mandatory 1 GB storage indicator sits below top-right avatar and Analytics Dashboard covers all 7 sections", () => {
  const sidebarJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "layout", "Sidebar.jsx"),
    "utf8"
  );
  assert.match(sidebarJsx, /Overview/);
  assert.equal(/StorageIndicator|used \/ 1 GB/.test(sidebarJsx), false);

  const headerJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "layout", "GlobalHeader.jsx"),
    "utf8"
  );
  assert.match(headerJsx, /<StorageIndicator/);

  const storageJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "layout", "StorageIndicator.jsx"),
    "utf8"
  );
  assert.match(storageJsx, /1024 \* 1024 \* 1024/);
  assert.match(storageJsx, /used \/ 1 GB/);
  assert.match(storageJsx, /remaining/);
  assert.match(storageJsx, /clampedPct >= 70/);
  assert.match(storageJsx, /clampedPct >= 90/);
  assert.match(storageJsx, /clampedPct >= 100/);

  const dashJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "Dashboard.jsx"),
    "utf8"
  );
  assert.match(dashJsx, /Personal Overview/);
  assert.match(dashJsx, /Document Analytics/);
  assert.match(dashJsx, /Sharing Analytics/);
  assert.match(dashJsx, /Document Activity Timeline/);
  assert.match(dashJsx, /Storage Analytics \(1 GB Allocation\)/);
  assert.match(dashJsx, /Security Overview/);
  assert.match(dashJsx, /Spam & Deleted Documents Overview/);
  assert.match(dashJsx, /ResponsiveContainer/);
});

test("Super Admin login button placement, multi-stage modal, 20 sidebar sections, and route guards", () => {
  const loginJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "auth", "LoginPage.jsx"),
    "utf8"
  );
  const featuresIdx = loginJsx.indexOf("PROJECT_FEATURES.map");
  const btnIdx = loginJsx.indexOf("Super Admin Login");
  const footerIdx = loginJsx.indexOf("Built for Privacy. Designed for Security.");
  assert.ok(featuresIdx > 0 && btnIdx > featuresIdx && footerIdx > btnIdx, "Super Admin Login button must sit below features and above footer");
  assert.match(loginJsx, /SuperAdminLoginModal/);

  const modalJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "security", "SuperAdminLoginModal.jsx"),
    "utf8"
  );
  assert.match(modalJsx, /superAdminService\.verifyEmail/);
  assert.match(modalJsx, /superAdminService\.verifyPassword/);
  assert.match(modalJsx, /superAdminService\.setupSecurityQuestions/);
  assert.match(modalJsx, /superAdminService\.verifySecurityQuestions/);

  const saLayoutJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "layout", "SuperAdminLayout.jsx"),
    "utf8"
  );
  for (const grp of [
    "OVERVIEW",
    "USER MANAGEMENT",
    "DOCUMENT MANAGEMENT",
    "SECURITY & AUDIT",
    "SYSTEM MANAGEMENT",
    "ADMINISTRATION",
  ]) {
    assert.ok(saLayoutJsx.includes(grp), `Missing Super Admin sidebar group ${grp}`);
  }
  const routeMatches = Array.from(saLayoutJsx.matchAll(/to:\s*"(\/super-admin[^"]*)"/g)).map((m) => m[1]);
  assert.equal(routeMatches.length, 20, "SuperAdminLayout must contain all 20 navigation sections");

  const protectedJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "routes", "ProtectedRoute.jsx"),
    "utf8"
  );
  assert.match(protectedJsx, /requireSuperAdmin/);
  assert.match(protectedJsx, /user\.role !== "super_admin"/);

  const appJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "App.jsx"),
    "utf8"
  );
  for (const r of routeMatches) {
    assert.ok(appJsx.includes(`path="${r}"`), `Missing Super Admin route ${r} in App.jsx`);
  }

  const settingsJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "superadmin", "SystemAdminSections.jsx"),
    "utf8"
  );
  assert.equal(/Create.*Admin|Add.*Admin|Promote/i.test(settingsJsx), false, "Must never expose create/promote admin UI");
});

test("Super Admin Forgot Password reuses PasswordWorkflowModal cleanly with dedicated routes and modal link", () => {
  const saModalJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "security", "SuperAdminLoginModal.jsx"),
    "utf8"
  );
  assert.match(saModalJsx, /\/super-admin\/forgot-password/);
  assert.match(saModalJsx, /Forgot password\?/);

  const saForgotJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "auth", "SuperAdminForgotPasswordPage.jsx"),
    "utf8"
  );
  assert.match(saForgotJsx, /PasswordWorkflowModal/);
  assert.match(saForgotJsx, /accountScope="super_admin"/);

  const pwModalJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "security", "PasswordWorkflowModal.jsx"),
    "utf8"
  );
  assert.match(pwModalJsx, /superAdminService/);
  assert.match(pwModalJsx, /accountScope === "super_admin"/);

  const appJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "App.jsx"),
    "utf8"
  );
  assert.match(appJsx, /path="\/super-admin\/forgot-password"/);
  assert.match(appJsx, /path="\/super-admin\/reset-password"/);
});

test("TrustVault favicon, Archive above Bin sidebar ordering, and Document Lock / Archive UI security", () => {
  const faviconPath = path.join(rootDir, "frontend", "public", "favicon.svg");
  assert.ok(fs.existsSync(faviconPath), "frontend/public/favicon.svg must exist");
  const faviconSvg = fs.readFileSync(faviconPath, "utf8");
  assert.match(faviconSvg, /#171717/);
  assert.match(faviconSvg, /<svg/);

  const indexHtml = fs.readFileSync(path.join(rootDir, "frontend", "index.html"), "utf8");
  assert.match(indexHtml, /href="\/favicon\.svg"/);

  const sidebarJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "layout", "Sidebar.jsx"),
    "utf8"
  );
  const archiveNavIdx = sidebarJsx.indexOf('label: "Archive"');
  const binNavIdx = sidebarJsx.indexOf('label: "Bin"');
  assert.ok(archiveNavIdx !== -1 && binNavIdx !== -1 && archiveNavIdx < binNavIdx, "Archive must appear directly above Bin in Sidebar");
  assert.equal(/label:\s*"Deleted Documents"/.test(sidebarJsx), false);

  const archiveJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "pages", "Archive.jsx"),
    "utf8"
  );
  const archiveSvcJs = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "services", "archiveService.js"),
    "utf8"
  );
  assert.equal(/localStorage|sessionStorage/.test(archiveJsx), false, "Archive.jsx must never use localStorage/sessionStorage");
  assert.equal(/localStorage|sessionStorage/.test(archiveSvcJs), false, "archiveService.js must never use localStorage/sessionStorage");
  assert.match(archiveJsx, /grantTokenRef/);
  assert.match(archiveJsx, /AbortController/);
  assert.match(archiveJsx, /pagehide/);
  assert.match(archiveJsx, /beforeunload/);
  assert.match(archiveJsx, /popstate/);
  assert.match(archiveJsx, /archiveService\.lock/);

  const appJsx = fs.readFileSync(path.join(rootDir, "frontend", "src", "App.jsx"), "utf8");
  assert.match(appJsx, /path="\/archive"/);
  assert.match(appJsx, /path="\/bin"/);

  const lockModalsJsx = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "components", "documents", "DocumentLockModals.jsx"),
    "utf8"
  );
  assert.match(lockModalsJsx, /DocumentPasswordPromptModal/);
  assert.match(lockModalsJsx, /ManageDocumentLockModal/);
  assert.match(lockModalsJsx, /classifyDocumentAccessError/);

  const apiClientJs = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "services", "apiClient.js"),
    "utf8"
  );
  assert.match(apiClientJs, /getInMemoryCsrfToken/);
  assert.match(apiClientJs, /instanceof Blob/);

  const formatJs = fs.readFileSync(
    path.join(rootDir, "frontend", "src", "utils", "format.js"),
    "utf8"
  );
  assert.match(formatJs, /ERR_NETWORK/);
  assert.match(formatJs, /Unable to reach the TrustVault server/);

  assert.equal(
    extractErrorMessage({ response: { data: { error: "Incorrect document password." } }, message: "Request failed" }),
    "Incorrect document password."
  );
  assert.match(
    extractErrorMessage({ code: "ERR_NETWORK", message: "Network Error" }),
    /Unable to reach the TrustVault server/
  );

  const appInitPy = fs.readFileSync(
    path.join(rootDir, "backend", "app", "__init__.py"),
    "utf8"
  );
  assert.match(appInitPy, /X-Document-Password/);
  assert.match(appInitPy, /X-Archive-Grant/);
});
