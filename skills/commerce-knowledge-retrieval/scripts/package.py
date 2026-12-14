#!/usr/bin/env python3
"""Build dist/commerce-knowledge-retrieval.zip for AgentArts import."""

import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
ZIP_PATH = DIST / "commerce-knowledge-retrieval.zip"
PACKAGE_ROOT = "commerce-knowledge-retrieval"
EXCLUDE_DIRS = {"dist", "__pycache__"}
EXCLUDE_SUFFIXES = {".pyc", ".pyo"}


def iter_files():
    for path in sorted(ROOT.rglob("*")):
        if not path.is_file():
            continue
        relative = path.relative_to(ROOT)
        if any(part in EXCLUDE_DIRS for part in relative.parts):
            continue
        if path.suffix in EXCLUDE_SUFFIXES:
            continue
        yield path, relative


def main() -> int:
    DIST.mkdir(exist_ok=True)
    with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path, relative in iter_files():
            archive.write(path, f"{PACKAGE_ROOT}/{relative.as_posix()}")
    print(ZIP_PATH)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
