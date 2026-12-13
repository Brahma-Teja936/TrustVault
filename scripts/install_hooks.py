#!/usr/bin/env python3
"""Configure TrustVault Git pre-commit and pre-push security hooks."""

import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    subprocess.run(["git", "config", "core.hooksPath", "scripts/hooks"], cwd=str(REPO_ROOT), check=True)
    print("Configured Git core.hooksPath -> scripts/hooks (pre-commit & pre-push active)")


if __name__ == "__main__":
    main()
