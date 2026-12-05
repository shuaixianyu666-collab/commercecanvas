"""Huawei Cloud AgentArts Skill directory validator and POSIX ZIP packager.

Pure Python 3 standard-library module with zero third-party dependencies.
Enforces AgentArts Skill constraints:
- Directory name matches lowercase hyphenated naming pattern
- SKILL.md YAML frontmatter `name` strictly equals the directory name
- Archive entries use POSIX forward slashes rooted under `<skill-name>/`
- Excludes `__pycache__`, `*.pyc`, `*.pyo`, `.git`, `.DS_Store`, etc.
- Final ZIP archive size strictly < 5MB
"""

from __future__ import annotations

import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path


SKILL_NAME_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
MAX_SKILL_NAME_LENGTH = 64
MAX_SKILL_ZIP_BYTES = 5 * 1024 * 1024

DEFAULT_SKILL_DIR = Path(__file__).resolve().parents[2] / "skills" / "image-generation"

_EXCLUDED_DIR_NAMES = {
    "__pycache__",
    ".git",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
}
_EXCLUDED_FILE_NAMES = {
    ".DS_Store",
    "Thumbs.db",
}
_EXCLUDED_SUFFIXES = {
    ".pyc",
    ".pyo",
}


class SkillPackageError(ValueError):
    """Raised when an AgentArts Skill directory or ZIP archive violates compliance rules."""


@dataclass(frozen=True)
class SkillPackageReport:
    """Summary returned after validating and packaging an AgentArts Skill ZIP."""

    skill_name: str
    zip_path: str
    total_bytes: int
    file_count: int
    skill_dir: str = ""
    entries: list[str] = field(default_factory=list)


def _strip_yaml_scalar(raw_value: str) -> str:
    value = raw_value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
        return value[1:-1].strip()
    return value


def _parse_skill_frontmatter(skill_md_text: str) -> dict[str, str]:
    """Parse top-level YAML frontmatter delimited by `---` using stdlib only."""
    normalized = skill_md_text.lstrip("\ufeff")
    lines = normalized.splitlines()
    if not lines or lines[0].strip() != "---":
        raise SkillPackageError("SKILL.md must start with YAML frontmatter delimiter '---'")

    end_idx: int | None = None
    for idx in range(1, len(lines)):
        if lines[idx].strip() == "---":
            end_idx = idx
            break

    if end_idx is None:
        raise SkillPackageError("SKILL.md YAML frontmatter is missing closing '---' delimiter")

    meta: dict[str, str] = {}
    current_key: str | None = None
    for raw_line in lines[1:end_idx]:
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if raw_line[0] in {" ", "\t"} and current_key is not None:
            meta[current_key] = f"{meta[current_key]} {stripped}".strip()
            continue
        if ":" not in raw_line:
            raise SkillPackageError(f"Invalid YAML frontmatter line in SKILL.md: {raw_line!r}")
        key, raw_val = raw_line.split(":", 1)
        cleaned_key = key.strip()
        if not cleaned_key:
            raise SkillPackageError(f"Empty key in SKILL.md YAML frontmatter: {raw_line!r}")
        meta[cleaned_key] = _strip_yaml_scalar(raw_val)
        current_key = cleaned_key

    return meta


def validate_skill_directory(skill_dir: str | Path) -> dict[str, str]:
    """Validate an AgentArts Skill directory and return its parsed frontmatter metadata."""
    skill_path = Path(skill_dir).resolve()
    if not skill_path.exists() or not skill_path.is_dir():
        raise SkillPackageError(f"Skill directory does not exist: {skill_path}")

    dir_name = skill_path.name
    if len(dir_name) > MAX_SKILL_NAME_LENGTH or not SKILL_NAME_PATTERN.fullmatch(dir_name):
        raise SkillPackageError(
            f"Skill directory name {dir_name!r} must match {SKILL_NAME_PATTERN.pattern!r} "
            f"and be <= {MAX_SKILL_NAME_LENGTH} characters"
        )

    skill_md_path = skill_path / "SKILL.md"
    if not skill_md_path.is_file():
        raise SkillPackageError(f"Missing required SKILL.md in {skill_path}")

    try:
        skill_md_text = skill_md_path.read_text(encoding="utf-8")
    except OSError as exc:
        raise SkillPackageError(f"Unable to read {skill_md_path}: {exc}") from exc

    meta = _parse_skill_frontmatter(skill_md_text)
    yaml_name = meta.get("name", "").strip()
    if not yaml_name:
        raise SkillPackageError("SKILL.md YAML frontmatter must define a non-empty 'name'")
    if len(yaml_name) > MAX_SKILL_NAME_LENGTH or not SKILL_NAME_PATTERN.fullmatch(yaml_name):
        raise SkillPackageError(
            f"SKILL.md frontmatter name {yaml_name!r} must match {SKILL_NAME_PATTERN.pattern!r}"
        )
    if yaml_name != dir_name:
        raise SkillPackageError(
            f"SKILL.md frontmatter name {yaml_name!r} does not match directory name {dir_name!r}"
        )

    description = meta.get("description", "").strip()
    if not description:
        raise SkillPackageError("SKILL.md YAML frontmatter must define a non-empty 'description'")

    return meta


def _should_exclude(rel_path: Path) -> bool:
    for part in rel_path.parts[:-1]:
        if part in _EXCLUDED_DIR_NAMES:
            return True
    if rel_path.name in _EXCLUDED_FILE_NAMES:
        return True
    if rel_path.suffix.lower() in _EXCLUDED_SUFFIXES:
        return True
    return False


def pack_agentarts_skill(
    output_zip: str | Path,
    skill_dir: str | Path | None = None,
    *,
    max_bytes: int = MAX_SKILL_ZIP_BYTES,
) -> SkillPackageReport:
    """Validate and package an AgentArts Skill directory into a POSIX-compliant ZIP < 5MB."""
    skill_path = Path(skill_dir).resolve() if skill_dir is not None else DEFAULT_SKILL_DIR.resolve()
    meta = validate_skill_directory(skill_path)
    skill_name = meta["name"]

    out_path = Path(output_zip).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    candidate_files: list[tuple[Path, str]] = []
    for file_path in sorted(skill_path.rglob("*"), key=lambda p: p.relative_to(skill_path).as_posix()):
        if not file_path.is_file():
            continue
        rel_path = file_path.relative_to(skill_path)
        if _should_exclude(rel_path):
            continue
        arcname = f"{skill_name}/{rel_path.as_posix()}"
        candidate_files.append((file_path, arcname))

    if not candidate_files:
        raise SkillPackageError(f"No packable files found in skill directory: {skill_path}")

    entries: list[str] = []
    with zipfile.ZipFile(out_path, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path, arcname in candidate_files:
            zf.write(file_path, arcname=arcname)
            entries.append(arcname)

    total_bytes = out_path.stat().st_size
    if total_bytes >= max_bytes:
        try:
            out_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise SkillPackageError(
            f"Packaged skill ZIP size ({total_bytes} bytes) exceeds limit ({max_bytes} bytes)"
        )

    return SkillPackageReport(
        skill_name=skill_name,
        zip_path=str(out_path),
        total_bytes=total_bytes,
        file_count=len(entries),
        skill_dir=str(skill_path),
        entries=entries,
    )
