#!/usr/bin/env python3
"""Offline knowledge retrieval for CommerceCanvas.

Standard library only. Reads assets/knowledge.jsonl and returns the citation
contract described in docs/knowledge/retrieval-contract.md.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from pathlib import Path

SCHEMA_VERSION = "1.0"
SKILL_VERSION = "0.1.0"
DEFAULT_TOP_K = 5
MAX_TOP_K = 20
MAX_QUERY_CHARS = 2000
FULL_COVERAGE_SCORE = 3.0

ASSET_DIR = Path(__file__).resolve().parent.parent / "assets"
KNOWLEDGE_PATH = ASSET_DIR / "knowledge.jsonl"
SOURCES_PATH = ASSET_DIR / "sources.json"
MANIFEST_PATH = ASSET_DIR / "manifest.json"

STOPWORDS = {
    "的", "了", "是", "在", "和", "与", "及", "或", "有", "无", "吗", "呢", "吧",
    "这", "那", "哪", "什么", "怎么", "怎样", "如何", "为什么", "是否", "可以",
    "请问", "一下", "一个", "哪些", "多少", "还", "也", "就", "都", "被", "把",
    "a", "an", "the", "is", "are", "to", "of", "and", "or", "for", "in", "on",
}

ASCII_TOKEN_RE = re.compile(r"[a-z0-9_]+")
CJK_RUN_RE = re.compile(r"[一-鿿]+")
PRODUCT_ID_RE = re.compile(r"(?<![A-Za-z0-9_])[A-Za-z0-9]{10}(?![A-Za-z0-9_])")
ERROR_CODE_RE = re.compile(r"AgentArts\.\d+", re.IGNORECASE)
LONG_NUMBER_RE = re.compile(r"(?<!\d)\d{8}(?!\d)")

# Common question words that would otherwise create noisy bigrams.
STOPWORD_BIGRAMS = {
    "什么", "怎么", "怎样", "如何", "是否", "可以", "哪些", "多少", "一个",
    "这个", "那个", "这些", "那些", "我们", "你们", "他们", "以及", "或者",
    "但是", "因为", "所以", "如果", "然后", "就是", "还是", "已经", "没有",
    "不能", "不会", "需要", "请问", "一下",
}

# Query-side synonyms: the corpus uses the formal wording, users often use
# the product-facing wording.
QUERY_EXPANSIONS = {
    "预算": ("价格",),
    "售价": ("价格",),
    "竞品": ("对比", "比较"),
    "实时": ("当前",),
}

# Currency codes and bare numbers are weak signals in rule questions.
WEAK_TOKENS = {"usd", "cny", "eur", "gbp", "jpy", "rmb"}


class RequestError(ValueError):
    """Raised when the request does not match the retrieval contract."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def expand_query(query: str) -> str:
    additions = []
    for term, synonyms in QUERY_EXPANSIONS.items():
        if term in query:
            additions.extend(synonyms)
    if not additions:
        return query
    return query + " " + " ".join(additions)


def tokenize(text: str) -> list[str]:
    """Tokenize Chinese with bigrams and ASCII with words/numbers."""
    text = text.lower()
    tokens: list[str] = []
    for match in ASCII_TOKEN_RE.finditer(text):
        token = match.group(0)
        if token not in STOPWORDS:
            tokens.append(token)
        for part in token.split("_"):
            if part and part != token and part not in STOPWORDS:
                tokens.append(part)
    for run in CJK_RUN_RE.findall(text):
        if len(run) == 1:
            if run not in STOPWORDS:
                tokens.append(run)
            continue
        for index in range(len(run) - 1):
            first, second = run[index], run[index + 1]
            if first in STOPWORDS or second in STOPWORDS:
                continue
            bigram = first + second
            if bigram in STOPWORD_BIGRAMS:
                continue
            tokens.append(bigram)
    return tokens


def load_chunks(path: Path = KNOWLEDGE_PATH) -> list[dict]:
    if not path.is_file():
        raise FileNotFoundError(f"knowledge file not found: {path}")
    chunks: list[dict] = []
    with path.open("r", encoding="utf-8") as handle:
        for line_number, line in enumerate(handle, 1):
            line = line.strip()
            if not line:
                continue
            try:
                chunk = json.loads(line)
            except json.JSONDecodeError as exc:
                raise ValueError(f"invalid JSONL at line {line_number}: {exc}") from exc
            required = {"chunk_id", "source_id", "title", "locator", "text"}
            missing = required - chunk.keys()
            if missing:
                raise ValueError(f"chunk line {line_number} missing {sorted(missing)}")
            chunks.append(chunk)
    if not chunks:
        raise ValueError("knowledge file is empty")
    return chunks


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(65536), b""):
            digest.update(block)
    return digest.hexdigest()


def verify_manifest(
    manifest_path: Path = MANIFEST_PATH,
    knowledge_path: Path = KNOWLEDGE_PATH,
    sources_path: Path = SOURCES_PATH,
    chunk_count: int | None = None,
) -> list[str]:
    """Return a list of integrity problems; empty means the package is intact."""
    errors: list[str] = []
    if not manifest_path.is_file():
        return [f"manifest not found: {manifest_path}"]
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return [f"cannot read manifest: {exc}"]
    for label, path, key in (
        ("knowledge", knowledge_path, "knowledge_sha256"),
        ("sources", sources_path, "sources_sha256"),
    ):
        if not path.is_file():
            errors.append(f"{label} file not found: {path}")
            continue
        if manifest.get(key) != sha256_file(path):
            errors.append(f"{label} sha256 mismatch")
    if chunk_count is not None and manifest.get("chunk_count") != chunk_count:
        errors.append("chunk count mismatch")
    return errors


class Retriever:
    def __init__(self, chunks: list[dict]):
        self.chunks = chunks
        self.term_frequencies: list[dict[str, int]] = []
        self.lengths: list[int] = []
        document_frequency: dict[str, int] = {}
        for chunk in chunks:
            tokens = tokenize(chunk["text"] + " " + chunk.get("title", ""))
            frequencies: dict[str, int] = {}
            for token in tokens:
                frequencies[token] = frequencies.get(token, 0) + 1
            self.term_frequencies.append(frequencies)
            self.lengths.append(len(tokens))
            for token in frequencies:
                document_frequency[token] = document_frequency.get(token, 0) + 1
        self.document_frequency = document_frequency
        self.document_count = len(chunks)
        self.average_length = sum(self.lengths) / max(self.document_count, 1)

    def _bm25(self, query_tokens: list[str], index: int) -> float:
        frequencies = self.term_frequencies[index]
        length = self.lengths[index]
        score = 0.0
        for token in query_tokens:
            frequency = frequencies.get(token)
            if not frequency:
                continue
            df = self.document_frequency.get(token, 0)
            idf = math.log((self.document_count - df + 0.5) / (df + 0.5) + 1.0)
            denominator = frequency + 1.5 * (
                1 - 0.75 + 0.75 * length / max(self.average_length, 1.0)
            )
            weight = 0.25 if token.isdigit() or token in WEAK_TOKENS else 1.0
            score += weight * idf * frequency * (1.5 + 1) / denominator
        return score

    def search(self, query: str, top_k: int, scope: str | None = None) -> list[dict]:
        query_tokens = list(dict.fromkeys(tokenize(expand_query(query))))
        if not query_tokens:
            return []
        product_ids = {
            match.group(0).lower()
            for match in PRODUCT_ID_RE.finditer(query)
            if any(char.isdigit() for char in match.group(0))
            and any(char.isalpha() for char in match.group(0))
        }
        error_codes = {match.group(0).lower() for match in ERROR_CODE_RE.finditer(query)}
        long_numbers = set(LONG_NUMBER_RE.findall(query))
        prefer_product_evidence = (
            len(product_ids) == 1
            and not any(word in query for word in ("对比", "比较", "重复"))
        )

        scored: list[tuple[float, int]] = []
        for index, chunk in enumerate(self.chunks):
            if scope and scope not in chunk.get("scope", []):
                continue
            haystack = (chunk["text"] + " " + chunk.get("title", "")).lower()
            score = self._bm25(query_tokens, index)
            if score <= 0:
                continue
            if prefer_product_evidence and "product_evidence" in chunk.get("scope", []):
                score += 2.0
            for product_id in product_ids:
                if product_id in haystack:
                    score += 6.0
            for error_code in error_codes:
                if error_code in haystack:
                    score += 6.0
            for number in long_numbers:
                if number in haystack:
                    score += 3.0
            scored.append((score, index))

        scored.sort(key=lambda item: (-item[0], self.chunks[item[1]]["chunk_id"]))
        results: list[dict] = []
        for score, index in scored[:top_k]:
            chunk = self.chunks[index]
            results.append(
                {
                    "source_id": chunk["source_id"],
                    "title": chunk["title"],
                    "locator": chunk["locator"],
                    "quote": chunk["text"],
                    "score": round(score, 4),
                    "path_or_url": chunk.get("path_or_url", ""),
                    "source_date": chunk.get("date", ""),
                    "license": chunk.get("license", ""),
                    "stale": bool(chunk.get("stale", False)),
                }
            )
        return results


def validate_request(request: object) -> tuple[str, int, str | None]:
    if not isinstance(request, dict):
        raise RequestError("INVALID_INPUT", "request must be a JSON object")
    query = request.get("query")
    if not isinstance(query, str):
        raise RequestError("INVALID_INPUT", "query must be a string")
    query = query.strip()
    if not query or len(query) > MAX_QUERY_CHARS:
        raise RequestError(
            "INVALID_INPUT", f"query must be 1-{MAX_QUERY_CHARS} characters"
        )
    top_k = request.get("top_k", DEFAULT_TOP_K)
    if isinstance(top_k, bool) or not isinstance(top_k, int) or not (1 <= top_k <= MAX_TOP_K):
        raise RequestError(
            "INVALID_INPUT", f"top_k must be an integer between 1 and {MAX_TOP_K}"
        )
    filters = request.get("filters", {})
    if filters is None:
        filters = {}
    if not isinstance(filters, dict):
        raise RequestError("INVALID_INPUT", "filters must be an object")
    scope = filters.get("scope")
    if scope is not None and not isinstance(scope, str):
        raise RequestError("INVALID_INPUT", "filters.scope must be a string")
    return query, top_k, scope


def error_response(request: object, code: str, message: str) -> dict:
    query = request.get("query") if isinstance(request, dict) else None
    return {
        "schema_version": SCHEMA_VERSION,
        "skill_version": SKILL_VERSION,
        "status": "error",
        "query": query,
        "results": [],
        "coverage": "none",
        "warnings": [],
        "error": {"code": code, "message": message},
    }


def retrieve(request: object, retriever: Retriever | None = None) -> dict:
    try:
        query, top_k, scope = validate_request(request)
    except RequestError as exc:
        return error_response(request, exc.code, str(exc))

    if retriever is None:
        try:
            retriever = Retriever(load_chunks())
        except (OSError, ValueError) as exc:
            return error_response(request, "DATASET_UNAVAILABLE", str(exc))

    results = retriever.search(query, top_k, scope)
    if not results:
        return {
            "schema_version": SCHEMA_VERSION,
            "skill_version": SKILL_VERSION,
            "status": "no_answer",
            "query": query,
            "results": [],
            "coverage": "none",
            "warnings": ["NO_RELEVANT_SOURCE"],
            "error": None,
        }

    coverage = "full" if results[0]["score"] >= FULL_COVERAGE_SCORE else "partial"
    warnings = ["LOW_COVERAGE"] if coverage == "partial" else []
    return {
        "schema_version": SCHEMA_VERSION,
        "skill_version": SKILL_VERSION,
        "status": "ok",
        "query": query,
        "results": results,
        "coverage": coverage,
        "warnings": warnings,
        "error": None,
    }


def self_check(sample_query: str = "15–40 USD 的预算边界包含 15 和 40 吗？") -> dict:
    """Verify file integrity, source consistency, and one sample query."""
    try:
        chunks = load_chunks()
        sources = json.loads(SOURCES_PATH.read_text(encoding="utf-8"))
        if not isinstance(sources, list):
            raise ValueError("sources.json must be an array")
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        return error_response({"query": sample_query}, "DATASET_UNAVAILABLE", str(exc))

    errors = verify_manifest(chunk_count=len(chunks))
    source_ids = {item.get("source_id") for item in sources if isinstance(item, dict)}
    missing = sorted({chunk["source_id"] for chunk in chunks} - source_ids)
    if missing:
        errors.append(f"missing source ids: {missing}")

    sample = retrieve({"query": sample_query, "top_k": 1}, retriever=Retriever(chunks))
    if errors:
        return error_response(
            {"query": sample_query}, "DATASET_UNAVAILABLE", "; ".join(errors)
        )
    return {
        "schema_version": SCHEMA_VERSION,
        "skill_version": SKILL_VERSION,
        "status": "ok",
        "checks": {
            "chunk_count": len(chunks),
            "source_count": len(sources),
            "sample_query": sample_query,
            "sample_status": sample["status"],
            "sample_top_source": (
                sample["results"][0]["source_id"] if sample.get("results") else None
            ),
        },
        "error": None,
    }


def emit(response: dict) -> None:
    sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")


def exit_code_for(response: dict) -> int:
    if response["status"] != "error":
        return 0
    return 2 if response["error"]["code"] == "INVALID_INPUT" else 3


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="CommerceCanvas offline knowledge retrieval")
    parser.add_argument(
        "--request-file",
        help="UTF-8 JSON request file; omit to read the request from stdin",
    )
    parser.add_argument(
        "--self-check",
        action="store_true",
        help="verify package integrity and run one sample query",
    )
    args = parser.parse_args(argv)

    if args.self_check:
        response = self_check()
        emit(response)
        return exit_code_for(response)

    try:
        if args.request_file:
            raw = Path(args.request_file).read_text(encoding="utf-8")
        else:
            raw = sys.stdin.read()
        request = json.loads(raw)
    except (OSError, json.JSONDecodeError) as exc:
        response = error_response(None, "INVALID_INPUT", f"cannot read request JSON: {exc}")
        emit(response)
        return 2

    response = retrieve(request)
    emit(response)
    return exit_code_for(response)


if __name__ == "__main__":
    raise SystemExit(main())
