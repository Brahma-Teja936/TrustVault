#!/usr/bin/env python3
"""
TrustVault Security & Secret Protection Gate
--------------------------------------------
Blocking security scanner for:
  - pre-commit  (staged files, staged blob contents, prohibited filenames/dirs)
  - pre-push    (outgoing commit range, modified/added/renamed files, force-added ignored files)
  - deploy      (full tracked tree + Vercel/Render config + dist bundle + source maps + GridFS privacy)
  - ci          (full tracked scan + deploy check)

NEVER prints matched secret values in stdout or logs (all sensitive values are redacted).
Returns exit code 1 whenever any CRITICAL or HIGH blocking finding is detected.
"""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]

# Prohibited file basenames and extensions (CRITICAL)
FORBIDDEN_ENV_FILENAMES = re.compile(r"(^|/)\.env(\..+)?$", re.IGNORECASE)
ALLOWED_ENV_EXAMPLES = {".env.example", "frontend/.env.example"}

FORBIDDEN_EXACT_FILENAMES = {
    "id_rsa",
    "id_ed25519",
    "credentials.json",
    "secrets.json",
    "service-account.json",
    "token.json",
}

FORBIDDEN_EXTENSIONS = {
    ".pem": ("CRITICAL", "Private cryptographic key / certificate"),
    ".key": ("CRITICAL", "Private key material"),
    ".p12": ("CRITICAL", "PKCS#12 private keystore"),
    ".pfx": ("CRITICAL", "PFX private certificate bundle"),
    ".jks": ("CRITICAL", "Java KeyStore credentials"),
    ".dump": ("CRITICAL", "Database export / dump"),
    ".sql": ("HIGH", "SQL database export / schema dump"),
    ".bak": ("CRITICAL", "Backup artifact"),
    ".backup": ("CRITICAL", "Backup artifact"),
    ".sqlite": ("HIGH", "Local SQLite database"),
    ".sqlite3": ("HIGH", "Local SQLite database"),
    ".db": ("HIGH", "Local database file"),
    ".log": ("HIGH", "Runtime log file (may contain tokens/session details)"),
}

FORBIDDEN_DIRS = (
    "uploads/",
    "private/",
    "backups/",
    "database-backups/",
    "instance/",
    "flask_session/",
    "secrets/",
    ".venv/",
    "venv/",
    "node_modules/",
)

PRIVATE_DOC_EXTENSIONS_IN_PUBLIC_DIRS = {".pdf", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt"}

PLACEHOLDER_HINTS = (
    "replace-with-",
    "your_mongodb",
    "your_api_key",
    "your-api-key",
    "your-secret",
    "<db_username>",
    "<db_password>",
    "your_api_key_here",
    "test-only-secret-key-not-for-production-use",
    "test-bootstrap-secret",
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=",
    "trustvault.sec",
    "@example.com",
    "trustvault.local",
)


@dataclass
class Finding:
    severity: str  # CRITICAL | HIGH | LOW
    category: str
    path: str
    line: int | None
    reason: str
    remediation: str


SECRET_PATTERNS: list[tuple[str, str, re.Pattern[str], str, str]] = [
    (
        "CRITICAL",
        "MongoDB Connection URI with Credentials",
        re.compile(r"mongodb(?:\+srv)?://([^/\s\"'`<>:]+):([^@\s\"'`<>]+)@([^\s\"'`<>]+)", re.IGNORECASE),
        "Detected a MongoDB URI embedding database username/password credentials.",
        "Move MONGO_URI to untracked .env / Render environment variables and remove credentials from tracked files.",
    ),
    (
        "CRITICAL",
        "Private Cryptographic Key Block",
        re.compile(r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----"),
        "Detected a PEM/SSH private key block.",
        "Remove the private key file/block immediately, add key path to .gitignore, and rotate the compromised key.",
    ),
    (
        "CRITICAL",
        "Cloud Access Key (AWS)",
        re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"),
        "Detected an AWS Access Key ID.",
        "Remove the key immediately, store credentials only in secret managers/env vars, and revoke/rotate it in IAM.",
    ),
    (
        "CRITICAL",
        "GitHub Personal Access Token",
        re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b"),
        "Detected a GitHub personal/app access token.",
        "Remove the token from source/files and revoke it immediately in GitHub Developer Settings.",
    ),
    (
        "CRITICAL",
        "Third-Party Live API Key / Token",
        re.compile(r"\b(?:sk_live_[0-9a-zA-Z]{16,}|AIza[0-9A-Za-z\-_]{35}|xox[baprs]-[0-9A-Za-z\-]{10,}|rnd_[A-Za-z0-9]{16,})\b"),
        "Detected a live third-party API or platform token.",
        "Remove the credential from tracked files and rotate it in the provider console.",
    ),
    (
        "CRITICAL",
        "Hardcoded JWT / Signed Bearer Token",
        re.compile(r"\beyJ[A-Za-z0-9_-]{12,}\.eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b"),
        "Detected a hardcoded signed JWT token.",
        "Remove hardcoded JWTs from source/config; tokens must only be minted dynamically at runtime.",
    ),
    (
        "CRITICAL",
        "Hardcoded Secret Key / Signing Secret",
        re.compile(
            r"(?i)\b(?:FLASK_SECRET_KEY|SECRET_KEY|JWT_SECRET|JWT_SECRET_KEY|SESSION_SECRET|"
            r"AUDIT_SIGNING_PRIVATE_KEY|ADMIN_BOOTSTRAP_SECRET|AWS_SECRET_ACCESS_KEY|SMTP_PASSWORD|"
            r"SUPER_ADMIN_PASSWORD|DB_PASSWORD|DATABASE_PASSWORD)\s*[:=]\s*['\"]([A-Za-z0-9+/=_!@#$%^&*.\-]{16,})['\"]"
        ),
        "Detected a hardcoded secret key, signing key, or administrative password assignment.",
        "Read secrets via os.getenv(...) at runtime and never commit literal secrets.",
    ),
    (
        "CRITICAL",
        "Environment Secret Assignment",
        re.compile(
            r"^(?:SECRET_KEY|MONGO_URI|TEST_MONGO_URI|JWT_SECRET|AUDIT_SIGNING_PRIVATE_KEY|"
            r"AWS_SECRET_ACCESS_KEY|SMTP_PASSWORD|SUPER_ADMIN_PASSWORD|ADMIN_BOOTSTRAP_SECRET)\s*=\s*(\S.+)$",
            re.MULTILINE,
        ),
        "Detected a populated secret value in an environment-style definition.",
        "Keep real secrets strictly in untracked .env or deployment secret settings; leave placeholders blank in .env.example.",
    ),
    (
        "HIGH",
        "Hardcoded Password Literal in Configuration/Code",
        re.compile(r"(?i)\b(?:smtp_pass|db_pass|mongo_password|root_password|super_admin_password)\s*[:=]\s*['\"]([^'\"]{8,})['\"]"),
        "Detected a potentially sensitive hardcoded password literal.",
        "Replace hardcoded passwords with environment variable lookups or clearly marked non-production placeholders.",
    ),
    (
        "CRITICAL",
        "VITE Exposed Backend Secret Identifier",
        re.compile(r"\bVITE_(?:SECRET_KEY|MONGO_URI|JWT_SECRET|DB_PASSWORD|AWS_SECRET|PRIVATE_KEY|SUPER_ADMIN_PASSWORD)\b"),
        "Detected a backend secret name prefixed with VITE_ (Vite exposes all VITE_* vars to browser JS bundles).",
        "Remove VITE_ prefix from sensitive server credentials; only keep public URLs in VITE_*.",
    ),
]


def _run_git(args: list[str], cwd: Path = REPO_ROOT) -> tuple[int, str]:
    proc = subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="ignore",
    )
    return proc.returncode, proc.stdout


def _norm_rel(rel_path: str) -> str:
    norm = rel_path.replace("\\", "/")
    return norm[2:] if norm.startswith("./") else norm


def _is_placeholder_line(line: str, path: str) -> bool:
    norm = line.lower()
    if any(hint in norm for hint in PLACEHOLDER_HINTS):
        return True
    if re.search(r"(?:^|=|://)\s*<[a-z0-9_.\-\s]+>", norm):
        return True
    if ("trustvault-ignore-secret:" in norm) and not FORBIDDEN_ENV_FILENAMES.search(_norm_rel(path)):
        return True
    if "tests/" in _norm_rel(path) or "test_" in os.path.basename(path):
        # Allow explicitly synthetic test strings in pytest/node tests only for non-key/non-cloud/non-URI literals
        if any(marker in norm for marker in ("strong", "superadminpass", "initialsapass", "resetsapass", "frontpass", "wrong")):
            return True
    return False


def _is_binary_bytes(raw: bytes) -> bool:
    return b"\x00" in raw[:4096]


def scan_path_metadata(rel_path: str) -> list[Finding]:
    norm = _norm_rel(rel_path)
    base = os.path.basename(norm).lower()
    ext = os.path.splitext(base)[1]
    findings: list[Finding] = []

    if FORBIDDEN_ENV_FILENAMES.search(norm) and norm not in ALLOWED_ENV_EXAMPLES:
        findings.append(
            Finding(
                severity="CRITICAL",
                category="Prohibited Environment File",
                path=norm,
                line=None,
                reason="Environment files (.env / .env.*) may contain live database passwords and secret keys.",
                remediation=f"Unstage/remove '{norm}' from Git tracking (git rm --cached {norm}) and ensure .gitignore excludes it.",
            )
        )

    if base in FORBIDDEN_EXACT_FILENAMES:
        findings.append(
            Finding(
                severity="CRITICAL",
                category="Prohibited Credentials File",
                path=norm,
                line=None,
                reason=f"Restricted credentials filename '{base}' must never be committed or deployed.",
                remediation=f"Remove '{norm}' from staging/repository and keep credentials out of version control.",
            )
        )

    if ext in FORBIDDEN_EXTENSIONS:
        sev, desc = FORBIDDEN_EXTENSIONS[ext]
        findings.append(
            Finding(
                severity=sev,
                category=f"Prohibited File Type ({ext})",
                path=norm,
                line=None,
                reason=f"{desc} files must not be committed or exposed in deployment.",
                remediation=f"Remove '{norm}' from Git/staging and ensure '{ext}' is excluded in .gitignore.",
            )
        )

    for restricted_dir in FORBIDDEN_DIRS:
        if norm.startswith(restricted_dir) or f"/{restricted_dir}" in norm:
            findings.append(
                Finding(
                    severity="CRITICAL",
                    category="Restricted Runtime / Upload Directory",
                    path=norm,
                    line=None,
                    reason=f"Files under restricted directory '{restricted_dir}' must never be tracked or pushed.",
                    remediation=f"Remove '{norm}' from Git index and confirm '{restricted_dir}' is in .gitignore.",
                )
            )
            break

    if (norm.startswith("frontend/src/") or norm.startswith("frontend/public/")) and ext in PRIVATE_DOC_EXTENSIONS_IN_PUBLIC_DIRS:
        findings.append(
            Finding(
                severity="CRITICAL",
                category="Private Document Inside Frontend Asset Tree",
                path=norm,
                line=None,
                reason="Uploaded/private document files must never be stored inside frontend/src or frontend/public.",
                remediation=f"Remove '{norm}' from frontend sources; private documents belong exclusively in MongoDB GridFS.",
            )
        )

    return findings


def scan_text_content(rel_path: str, text: str) -> list[Finding]:
    norm = _norm_rel(rel_path)
    findings: list[Finding] = []
    if norm in ALLOWED_ENV_EXAMPLES:
        # Ensure .env.example never secretly holds real values
        for idx, line in enumerate(text.splitlines(), 1):
            m = SECRET_PATTERNS[0][2].search(line)
            if m and not _is_placeholder_line(line, norm):
                findings.append(
                    Finding(
                        severity="CRITICAL",
                        category="Credential Inside Example Env File",
                        path=norm,
                        line=idx,
                        reason="Example environment file appears to contain real credentials instead of blank/placeholders.",
                        remediation="Replace value with a blank field or clear non-secret placeholder.",
                    )
                )
        return findings

    for idx, line in enumerate(text.splitlines(), 1):
        for sev, category, pattern, reason, remediation in SECRET_PATTERNS:
            if not pattern.search(line):
                continue
            # Never print raw secret! Only check safe placeholder context.
            if category in ("MongoDB Connection URI with Credentials", "Environment Secret Assignment", "Hardcoded Secret Key / Signing Secret", "Hardcoded Password Literal in Configuration/Code"):
                if _is_placeholder_line(line, norm):
                    continue
            if category == "Third-Party Live API Key / Token" and "# trustvault-ignore-secret:" in line.lower():
                continue
            # Allow test-suite synthetic negative assertions inside security tests when clearly non-live
            if ("scripts/security_scan.py" in norm or "tests/test_secret_protection.py" in norm or ".gitleaks.toml" in norm):
                continue
            findings.append(
                Finding(
                    severity=sev,
                    category=category,
                    path=norm,
                    line=idx,
                    reason=f"{reason} (matched value [REDACTED])",
                    remediation=remediation,
                )
            )
            break  # One blocking match per line to keep output focused

    return findings


def _scan_file_bytes(rel_path: str, raw: bytes) -> list[Finding]:
    findings = scan_path_metadata(rel_path)
    if not _is_binary_bytes(raw):
        findings.extend(scan_text_content(rel_path, raw.decode("utf-8", errors="ignore")))
    return findings


def run_pre_commit() -> list[Finding]:
    findings: list[Finding] = []

    # Check staged files (Added, Copied, Modified, Renamed)
    rc, staged_out = _run_git(["diff", "--cached", "--name-only", "--diff-filter=ACMR"])
    staged_files = [p.strip() for p in staged_out.splitlines() if p.strip()] if rc == 0 else []

    # Also catch any force-added ignored files in the index
    rc_ign, ign_out = _run_git(["ls-files", "-i", "--exclude-standard", "--cached"])
    if rc_ign == 0:
        for p in [x.strip() for x in ign_out.splitlines() if x.strip()]:
            if p not in staged_files:
                staged_files.append(p)
            findings.append(
                Finding(
                    severity="CRITICAL",
                    category="Force-Added Ignored File",
                    path=p,
                    line=None,
                    reason="An ignored/restricted file is staged in the Git index.",
                    remediation=f"Unstage it cleanly via: git reset HEAD -- {p}",
                )
            )

    for rel_path in staged_files:
        proc = subprocess.run(
            ["git", "show", f":{rel_path}"],
            cwd=str(REPO_ROOT),
            capture_output=True,
        )
        if proc.returncode == 0:
            findings.extend(_scan_file_bytes(rel_path, proc.stdout))
        else:
            findings.extend(scan_path_metadata(rel_path))

    return findings


def _get_push_commit_range(commits_arg: str | None = None) -> list[str]:
    if commits_arg:
        rc, out = _run_git(["rev-list", commits_arg])
        return [c.strip() for c in out.splitlines() if c.strip()] if rc == 0 else []

    commits: list[str] = []
    if not sys.stdin.isatty():
        lines = [ln.strip() for ln in sys.stdin.read().splitlines() if ln.strip()]
        zero = "0" * 40
        for line in lines:
            parts = line.split()
            if len(parts) < 4:
                continue
            _, local_sha, _, remote_sha = parts[:4]
            if local_sha == zero:
                continue  # Branch deletion
            rev_spec = local_sha if remote_sha == zero else f"{remote_sha}..{local_sha}"
            rc, out = _run_git(["rev-list", rev_spec])
            if rc == 0:
                commits.extend(c.strip() for c in out.splitlines() if c.strip())

    if not commits:
        # Fallback if invoked manually without stdin: compare HEAD against upstream or inspect HEAD
        rc_up, up_out = _run_git(["rev-list", "@{u}..HEAD"])
        if rc_up == 0:
            commits = [c.strip() for c in up_out.splitlines() if c.strip()]
        else:
            rc_h, h_out = _run_git(["rev-list", "-n", "1", "HEAD"])
            if rc_h == 0:
                commits = [c.strip() for c in h_out.splitlines() if c.strip()]

    return list(dict.fromkeys(commits))


def run_pre_push(commits_arg: str | None = None) -> list[Finding]:
    findings: list[Finding] = []

    # Check if any ignored files are tracked in HEAD/index
    rc_ign, ign_out = _run_git(["ls-files", "-i", "--exclude-standard"])
    if rc_ign == 0:
        for p in [x.strip() for x in ign_out.splitlines() if x.strip()]:
            findings.append(
                Finding(
                    severity="CRITICAL",
                    category="Tracked Ignored File in Outgoing Push",
                    path=p,
                    line=None,
                    reason="A .gitignore-excluded file is tracked and would be pushed to remote.",
                    remediation=f"Remove from Git tracking (preserving local file): git rm --cached {p}",
                )
            )

    commits = _get_push_commit_range(commits_arg)
    scanned_paths: set[str] = set()
    for commit in commits:
        rc_files, f_out = _run_git(["diff-tree", "--no-commit-id", "--name-only", "-r", "-M", "-C", commit])
        if rc_files != 0:
            continue
        for rel_path in [x.strip() for x in f_out.splitlines() if x.strip()]:
            key = f"{commit}:{rel_path}"
            if key in scanned_paths:
                continue
            scanned_paths.add(key)
            proc = subprocess.run(
                ["git", "show", f"{commit}:{rel_path}"],
                cwd=str(REPO_ROOT),
                capture_output=True,
            )
            if proc.returncode == 0:
                findings.extend(_scan_file_bytes(rel_path, proc.stdout))

        # Also inspect commit patch additions specifically so overwritten secrets in history are caught
        rc_diff, diff_out = _run_git(["show", "--pretty=format:", commit])
        if rc_diff == 0:
            cur_file = "<commit-diff>"
            for ln in diff_out.splitlines():
                if ln.startswith("+++ b/"):
                    cur_file = ln[6:]
                elif ln.startswith("+") and not ln.startswith("+++"):
                    findings.extend(scan_text_content(cur_file, ln[1:]))

    return findings


def run_deploy_and_ci_checks(include_dist: bool = True) -> list[Finding]:
    findings: list[Finding] = []

    # 1. Full tracked repository audit
    rc_ls, ls_out = _run_git(["ls-files"])
    tracked = [x.strip() for x in ls_out.splitlines() if x.strip()] if rc_ls == 0 else []
    for rel_path in tracked:
        full_path = REPO_ROOT / rel_path
        if full_path.is_file():
            findings.extend(_scan_file_bytes(rel_path, full_path.read_bytes()))

    # 2. Check force-tracked ignored files
    rc_ign, ign_out = _run_git(["ls-files", "-i", "--exclude-standard"])
    if rc_ign == 0:
        for p in [x.strip() for x in ign_out.splitlines() if x.strip()]:
            findings.append(
                Finding(
                    severity="CRITICAL",
                    category="Ignored File Tracked by Git",
                    path=p,
                    line=None,
                    reason="Sensitive/ignored file is tracked by Git.",
                    remediation=f"Run: git rm --cached {p}",
                )
            )

    # 3. Render Backend Deployment Safety Checks
    render_yaml = REPO_ROOT / "render.yaml"
    if render_yaml.is_file():
        r_txt = render_yaml.read_text(encoding="utf-8", errors="ignore")
        if re.search(r"FLASK_ENV.*\n\s*value:\s*development", r_txt, re.IGNORECASE):
            findings.append(
                Finding(
                    severity="CRITICAL",
                    category="Render Production Config Vulnerability",
                    path="render.yaml",
                    line=None,
                    reason="FLASK_ENV is set to development in Render deployment manifest.",
                    remediation="Set FLASK_ENV value to production in render.yaml.",
                )
            )
        if "SESSION_COOKIE_SECURE" in r_txt and re.search(r"SESSION_COOKIE_SECURE.*\n\s*value:\s*['\"]?false", r_txt, re.IGNORECASE):
            findings.append(
                Finding(
                    severity="CRITICAL",
                    category="Render Insecure Cookie Config",
                    path="render.yaml",
                    line=None,
                    reason="SESSION_COOKIE_SECURE is disabled in Render production configuration.",
                    remediation="Set SESSION_COOKIE_SECURE value to true in render.yaml.",
                )
            )

    wsgi_py = REPO_ROOT / "backend" / "wsgi.py"
    if wsgi_py.is_file():
        w_txt = wsgi_py.read_text(encoding="utf-8", errors="ignore")
        if re.search(r"debug\s*=\s*True", w_txt):
            findings.append(
                Finding(
                    severity="CRITICAL",
                    category="Render WSGI Debug Mode Enabled",
                    path="backend/wsgi.py",
                    line=None,
                    reason="Production WSGI entrypoint must never enable debug=True.",
                    remediation="Remove debug=True from backend/wsgi.py.",
                )
            )

    # 4. Vercel Frontend Build & Source-Map Safety Checks
    dist_dir = REPO_ROOT / "frontend" / "dist"
    if include_dist and dist_dir.is_dir():
        for root_str, _, files in os.walk(dist_dir):
            root_path = Path(root_str)
            for fname in files:
                fpath = root_path / fname
                rel = str(fpath.relative_to(REPO_ROOT)).replace("\\", "/")
                if fname.endswith(".map"):
                    findings.append(
                        Finding(
                            severity="HIGH",
                            category="Production Source Map Exposed",
                            path=rel,
                            line=None,
                            reason="JavaScript source maps in frontend/dist expose full frontend source structure.",
                            remediation="Disable build.sourcemap in vite.config.js and rebuild frontend/dist.",
                        )
                    )
                if fname.startswith(".env"):
                    findings.append(
                        Finding(
                            severity="CRITICAL",
                            category="Environment File Packaged in Dist",
                            path=rel,
                            line=None,
                            reason=".env file must never exist inside Vercel build output.",
                            remediation=f"Remove {rel} immediately.",
                        )
                    )
                if fname.endswith((".js", ".html", ".json")):
                    raw = fpath.read_bytes()
                    findings.extend(scan_text_content(rel, raw.decode("utf-8", errors="ignore")))

    return findings


def _dedupe(findings: list[Finding]) -> list[Finding]:
    seen: set[tuple[str, str, str, int | None]] = set()
    out: list[Finding] = []
    for f in findings:
        key = (f.severity, f.category, f.path, f.line)
        if key not in seen:
            seen.add(key)
            out.append(f)
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="TrustVault Secret & Confidential File Security Gate")
    parser.add_argument(
        "--mode",
        choices=("pre-commit", "pre-push", "ci", "deploy"),
        default="deploy",
        help="Execution gate mode",
    )
    parser.add_argument(
        "--commits",
        default=None,
        help="Optional git rev-list expression for pre-push testing (e.g. origin/main..HEAD)",
    )
    parser.add_argument(
        "--skip-dist",
        action="store_true",
        help="Skip scanning frontend/dist (useful in CI before frontend build step)",
    )
    args = parser.parse_args()

    if args.mode == "pre-commit":
        findings = run_pre_commit()
        block_banner = "BLOCK COMMIT"
    elif args.mode == "pre-push":
        findings = run_pre_push(args.commits)
        block_banner = "BLOCK GIT PUSH"
    else:
        findings = run_deploy_and_ci_checks(include_dist=not args.skip_dist)
        block_banner = "BLOCK PRODUCTION DEPLOYMENT" if args.mode == "deploy" else "BLOCK CI PIPELINE"

    findings = _dedupe(findings)
    blocking = [f for f in findings if f.severity in ("CRITICAL", "HIGH")]
    informational = [f for f in findings if f.severity == "LOW"]

    if blocking:
        print(f"\n[TrustVault Security Gate] {block_banner} — {len(blocking)} blocking finding(s) detected:\n", file=sys.stderr)
        for idx, f in enumerate(blocking, 1):
            loc = f"{f.path}:{f.line}" if f.line else f.path
            print(f"  {idx}. [{f.severity}] {f.category}", file=sys.stderr)
            print(f"     File   : {loc}", file=sys.stderr)
            print(f"     Reason : {f.reason}", file=sys.stderr)
            print(f"     Fix    : {f.remediation}\n", file=sys.stderr)
        return 1

    if informational:
        print(f"[TrustVault Security Gate] {len(informational)} informational note(s) ({args.mode}).")
    print(f"[TrustVault Security Gate] PASS ({args.mode}): 0 blocking findings detected.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
