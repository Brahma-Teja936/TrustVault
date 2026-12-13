import base64
import os
import secrets
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
SCANNER_SRC = REPO_ROOT / "scripts" / "security_scan.py"
HOOKS_SRC = REPO_ROOT / "scripts" / "hooks"


def _run(cmd: list[str], cwd: Path, input_text: str | None = None, check: bool = False) -> subprocess.CompletedProcess[str]:
    kwargs: dict = {
        "cwd": str(cwd),
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "text": True,
    }
    if input_text is not None:
        kwargs["input"] = input_text
    else:
        kwargs["stdin"] = subprocess.DEVNULL
    return subprocess.run(cmd, check=check, **kwargs)


def _init_temp_repo(tmp_path: Path) -> Path:
    repo = tmp_path / "tv_sec_test"
    repo.mkdir(parents=True, exist_ok=True)
    _run(["git", "init"], repo, check=True)
    _run(["git", "config", "user.email", "tester@example.com"], repo, check=True)
    _run(["git", "config", "user.name", "Sec Tester"], repo, check=True)
    (repo / "scripts" / "hooks").mkdir(parents=True, exist_ok=True)
    shutil.copyfile(SCANNER_SRC, repo / "scripts" / "security_scan.py")
    shutil.copyfile(HOOKS_SRC / "pre-commit", repo / "scripts" / "hooks" / "pre-commit")
    shutil.copyfile(HOOKS_SRC / "pre-push", repo / "scripts" / "hooks" / "pre-push")
    shutil.copyfile(HOOKS_SRC / "pre-commit", repo / ".git" / "hooks" / "pre-commit")
    shutil.copyfile(HOOKS_SRC / "pre-push", repo / ".git" / "hooks" / "pre-push")
    _run(["git", "config", "core.hooksPath", "scripts/hooks"], repo, check=True)
    shutil.copyfile(REPO_ROOT / ".gitignore", repo / ".gitignore")
    (repo / "README.md").write_text("# Clean Repo\n", encoding="utf-8")
    _run(["git", "add", ".gitignore", "README.md", "scripts/security_scan.py"], repo, check=True)
    c0 = _run(["git", "commit", "--no-verify", "-m", "initial clean commit"], repo)
    assert c0.returncode == 0, f"STDOUT={c0.stdout}\nSTDERR={c0.stderr}"
    return repo


def _run_scanner(repo: Path, *args: str, stdin_text: str | None = None) -> subprocess.CompletedProcess[str]:
    return _run([sys.executable, str(repo / "scripts" / "security_scan.py"), *args], repo, input_text=stdin_text)


def test_secret_scanner_blocks_all_10_prohibited_categories_and_allows_safe_code(tmp_path):
    repo = _init_temp_repo(tmp_path)

    def reset_staging():
        _run(["git", "reset", "-q"], repo, check=True)

    # 1. .env staged -> BLOCK (even force-added)
    sample_env_secret = "sample-leak-" + secrets.token_hex(6)
    secret_env_name = "_".join(["SECRET", "KEY"])
    (repo / ".env").write_text(f"{secret_env_name}={sample_env_secret}\n", encoding="utf-8")
    _run(["git", "add", "-f", ".env"], repo, check=True)
    r1 = _run_scanner(repo, "--mode", "pre-commit")
    assert r1.returncode != 0 and "BLOCK COMMIT" in r1.stderr
    assert sample_env_secret not in r1.stderr  # Never leaks secret value
    reset_staging()
    (repo / ".env").unlink()

    # 2. MongoDB password in source -> BLOCK
    bad_mongo = repo / "backend_cfg.py"
    mongo_pass = "TestPass" + secrets.token_hex(4)
    mongo_uri = f"mongodb+srv://testuser:{mongo_pass}@cluster0.mockdb.invalid/trustvault"
    bad_mongo.write_text(f'MONGO_URI = "{mongo_uri}"\n', encoding="utf-8")
    _run(["git", "add", "backend_cfg.py"], repo, check=True)
    r2 = _run_scanner(repo, "--mode", "pre-commit")
    assert r2.returncode != 0 and "MongoDB" in r2.stderr and mongo_pass not in r2.stderr
    reset_staging()
    bad_mongo.unlink()

    # 3. Flask secret key hardcoded -> BLOCK
    bad_flask = repo / "app_secret.py"
    flask_secret = secrets.token_hex(20)
    bad_flask.write_text(f'{secret_env_name} = "{flask_secret}"\n', encoding="utf-8")
    _run(["git", "add", "app_secret.py"], repo, check=True)
    r3 = _run_scanner(repo, "--mode", "pre-commit")
    assert r3.returncode != 0 and "Secret Key" in r3.stderr and flask_secret not in r3.stderr
    reset_staging()
    bad_flask.unlink()

    # 4. Private .pem file staged -> BLOCK
    pem_label = " ".join(["PRIVATE", "KEY"])
    pem_body = base64.b64encode(os.urandom(12)).decode("ascii")
    pem_block = f"-----BEGIN {pem_label}-----\n{pem_body}\n-----END {pem_label}-----\n"
    (repo / "private_tls.pem").write_text(pem_block, encoding="utf-8")
    _run(["git", "add", "-f", "private_tls.pem"], repo, check=True)
    r4 = _run_scanner(repo, "--mode", "pre-commit")
    assert r4.returncode != 0 and "Prohibited File Type (.pem)" in r4.stderr
    reset_staging()
    (repo / "private_tls.pem").unlink()

    # 5. Database backup staged -> BLOCK
    (repo / "prod_export.bak").write_text("backup bytes", encoding="utf-8")
    _run(["git", "add", "-f", "prod_export.bak"], repo, check=True)
    r5 = _run_scanner(repo, "--mode", "pre-commit")
    assert r5.returncode != 0 and "Prohibited File Type (.bak)" in r5.stderr
    reset_staging()
    (repo / "prod_export.bak").unlink()

    # 6. Private user document staged inside frontend/src -> BLOCK
    (repo / "frontend" / "src").mkdir(parents=True, exist_ok=True)
    (repo / "frontend" / "src" / "confidential_payroll.pdf").write_bytes(b"%PDF-1.4\n%%EOF\n")
    _run(["git", "add", "frontend/src/confidential_payroll.pdf"], repo, check=True)
    r6 = _run_scanner(repo, "--mode", "pre-commit")
    assert r6.returncode != 0 and "Private Document Inside Frontend Asset Tree" in r6.stderr
    reset_staging()
    (repo / "frontend" / "src" / "confidential_payroll.pdf").unlink()

    # 7. JWT secret / VITE secret in frontend code -> BLOCK
    bad_fe = repo / "frontend" / "src" / "leaked.js"
    hdr = base64.urlsafe_b64encode(b'{"alg":"HS256","typ":"JWT"}').decode("ascii").rstrip("=")
    pay = base64.urlsafe_b64encode(b'{"sub":"test","role":"user"}').decode("ascii").rstrip("=")
    sig = secrets.token_urlsafe(16)
    fake_jwt = f"{hdr}.{pay}.{sig}"
    bad_fe.write_text(f'const tok = "{fake_jwt}";\n', encoding="utf-8")
    _run(["git", "add", "frontend/src/leaked.js"], repo, check=True)
    r7 = _run_scanner(repo, "--mode", "pre-commit")
    assert r7.returncode != 0 and "JWT" in r7.stderr
    reset_staging()
    bad_fe.unlink()

    # 8 & 9. Secret committed earlier + outgoing push -> Detect & BLOCK pre-push
    leaked_hist = repo / "committed_secret.py"
    aws_var = "_".join(["AWS", "SECRET", "ACCESS", "KEY"])
    aws_val = "TestCommitted" + secrets.token_hex(12)
    leaked_hist.write_text(f'{aws_var} = "{aws_val}"\n', encoding="utf-8")
    _run(["git", "add", "committed_secret.py"], repo, check=True)
    _run(["git", "commit", "--no-verify", "-m", "bad commit"], repo, check=True)
    r8 = _run_scanner(repo, "--mode", "pre-push", "--commits", "HEAD~1..HEAD")
    assert r8.returncode != 0 and "BLOCK GIT PUSH" in r8.stderr and aws_val not in r8.stderr
    _run(["git", "reset", "--hard", "HEAD~1"], repo, check=True)

    # 10. Secret in production build dist/assets -> BLOCK deploy
    dist_assets = repo / "frontend" / "dist" / "assets"
    dist_assets.mkdir(parents=True, exist_ok=True)
    dist_pass = "DistPass" + secrets.token_hex(4)
    dist_uri = f"mongodb+srv://testuser:{dist_pass}@cluster0.mockdb.invalid/"
    (dist_assets / "index-leak.js").write_text(f'var s = "{dist_uri}";\n', encoding="utf-8")
    r10 = _run_scanner(repo, "--mode", "deploy")
    assert r10.returncode != 0 and "BLOCK PRODUCTION DEPLOYMENT" in r10.stderr
    (dist_assets / "index-leak.js").unlink()

    # 11, 12, 13. Fake placeholder, normal source code, and public frontend config -> ALLOW
    (repo / ".env.example").write_text("SECRET_KEY=replace-with-strong-secret\nMONGO_URI=your_mongodb_atlas_connection_string\n", encoding="utf-8")
    (repo / "frontend" / ".env.example").write_text("VITE_API_BASE_URL=\n", encoding="utf-8")
    (repo / "frontend" / "src" / "clean.js").write_text('export const DEMO_PLACEHOLDER = "YOUR_API_KEY_HERE";\nexport const API_PATH = "/api/documents";\n', encoding="utf-8")
    _run(["git", "add", ".env.example", "frontend/.env.example", "frontend/src/clean.js"], repo, check=True)
    r_ok = _run_scanner(repo, "--mode", "pre-commit")
    assert r_ok.returncode == 0 and "PASS" in r_ok.stdout

    # Verify pre-commit hook script content invokes security_scan.py --mode pre-commit cleanly
    pre_commit_txt = (repo / ".git" / "hooks" / "pre-commit").read_text(encoding="utf-8")
    assert "security_scan.py" in pre_commit_txt and "--mode pre-commit" in pre_commit_txt
    pre_push_txt = (repo / ".git" / "hooks" / "pre-push").read_text(encoding="utf-8")
    assert "security_scan.py" in pre_push_txt and "--mode pre-push" in pre_push_txt

    # 14. Clean repository deploy -> ALLOW
    _run(["git", "commit", "--no-verify", "-m", "add clean config"], repo, check=True)
    r_deploy = _run_scanner(repo, "--mode", "deploy")
    assert r_deploy.returncode == 0 and "PASS (deploy)" in r_deploy.stdout


def test_real_trustvault_repository_passes_deploy_and_ci_gates():
    proc = _run([sys.executable, str(SCANNER_SRC), "--mode", "deploy"], REPO_ROOT)
    assert proc.returncode == 0, proc.stderr
    assert "PASS (deploy)" in proc.stdout
