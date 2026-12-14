#!/usr/bin/env python3
"""Regenerate assets/manifest.json for the knowledge retrieval skill."""

import hashlib
import json
from datetime import date
from pathlib import Path

ASSET_DIR = Path(__file__).resolve().parent.parent / "assets"
KNOWLEDGE_PATH = ASSET_DIR / "knowledge.jsonl"
SOURCES_PATH = ASSET_DIR / "sources.json"
MANIFEST_PATH = ASSET_DIR / "manifest.json"
SCHEMA_VERSION = "1.0"
SKILL_VERSION = "0.1.0"


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(65536), b""):
            digest.update(block)
    return digest.hexdigest()


def main() -> int:
    chunks = [
        json.loads(line)
        for line in KNOWLEDGE_PATH.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    sources = json.loads(SOURCES_PATH.read_text(encoding="utf-8"))
    manifest = {
        "schema_version": SCHEMA_VERSION,
        "skill_version": SKILL_VERSION,
        "generated_at": date.today().isoformat(),
        "knowledge_file": KNOWLEDGE_PATH.name,
        "knowledge_sha256": sha256_file(KNOWLEDGE_PATH),
        "chunk_count": len(chunks),
        "source_file": SOURCES_PATH.name,
        "sources_sha256": sha256_file(SOURCES_PATH),
        "source_count": len(sources),
    }
    MANIFEST_PATH.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
