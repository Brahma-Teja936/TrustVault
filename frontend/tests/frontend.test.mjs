import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildLoginRedirectUrl,
  shouldHandleGlobal401,
} from "../src/services/apiClient.js";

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
