"""Load and validate a versioned, read-only synthetic catalog."""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import hashlib
import json
import math
from pathlib import Path
import re
import unicodedata

ID = re.compile(r"SIM-[A-Z0-9]+(?:-[A-Z0-9]+)+", re.ASCII)
FIELD = re.compile(r"[a-z][a-z0-9_]{0,63}", re.ASCII)
CATEGORY = re.compile(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)+", re.ASCII)
AVAILABLE = frozenset({"in_stock", "out_of_stock", "unknown"})
SALES_UNITS = frozenset({"single", "set", "unknown"})
ROOT = Path(__file__).resolve().parents[1]
MAX_CATALOG_BYTES = 8 * 1024 * 1024


class CatalogError(ValueError):
    """An invalid or unavailable catalog."""


def reject_constant(value):
    raise CatalogError(f"Invalid JSON constant: {value}.")


def unique_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise CatalogError(f"Duplicate JSON key: {key}.")
        result[key] = value
    return result


def parse_json(raw):
    return json.loads(raw, parse_constant=reject_constant, object_pairs_hook=unique_keys)


def bounded_bytes(path, limit=MAX_CATALOG_BYTES):
    with path.open("rb") as stream:
        content = stream.read(limit + 1)
    if len(content) > limit:
        raise CatalogError(f"{path.name} exceeds the size limit.")
    return content


def check(condition, message):
    if not condition:
        raise CatalogError(message)


def string_list(value, allow_empty=False):
    return isinstance(value, list) and (allow_empty or bool(value)) and all(
        isinstance(item, str) and bool(item.strip()) for item in value
    )


def normalize(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def read_products(raw, categories, version):
    rows = {}
    for number, line in enumerate(raw.decode("utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            item = parse_json(line)
            check(isinstance(item, dict), "Expected a product object.")
            validate_product(item, categories, version)
            pid = item["product_id"]
            check(pid not in rows, "Duplicate product ID.")
            rows[pid] = item
        except (ValueError, KeyError, TypeError, OverflowError) as exc:
            raise CatalogError(f"Invalid record at line {number}: {exc}") from exc
    check(bool(rows), "The catalog contains no products.")
    return rows


def validate_product(item, categories, version):
    pid = item["product_id"]
    check(isinstance(pid, str) and 0 < len(pid) <= 64 and ID.fullmatch(pid), "Invalid product ID.")
    category_id = item["category_id"]
    category = categories.get(category_id)
    check(category is not None and item["category_path"] == category["path_zh"], "Invalid category or path.")
    check(item["currency"] == "USD" and item["data_mode"] == "synthetic", "Invalid currency or data mode.")
    check(item["source_ref"] == f"synthetic-catalog://commercecanvas/{version}/{pid}", "Invalid source reference.")
    for field in ("name_zh", "name_en", "description"):
        check(isinstance(item[field], str) and bool(item[field].strip()), f"Invalid {field}.")
    check(string_list(item["keywords"], allow_empty=True), "Invalid keywords.")
    price = item["price_minor"]
    check(price is None or type(price) is int and price > 0, "Invalid price_minor.")
    check(item["availability"] in AVAILABLE and item["sales_unit"] in SALES_UNITS, "Invalid sale metadata.")
    if item["sales_unit"] == "set":
        check(type(item.get("set_count")) is int and item["set_count"] >= 2, "Invalid or missing set_count.")
    else:
        check("set_count" not in item, "set_count is only valid for sets.")
    attributes = item["attributes"]
    check(isinstance(attributes, list), "Invalid attributes.")
    seen = set()
    for attr in attributes:
        check(isinstance(attr, dict) and {"key", "value", "unit"} <= attr.keys(), "Invalid attribute.")
        key, value, unit = attr["key"], attr["value"], attr["unit"]
        check(isinstance(key, str) and FIELD.fullmatch(key) and key not in seen, "Invalid or duplicate attribute key.")
        check(type(value) in (str, int, float, bool) and
              (not isinstance(value, float) or math.isfinite(value)), "Invalid attribute value.")
        check(unit is None or isinstance(unit, str) and bool(unit.strip()), "Invalid attribute unit.")
        seen.add(key)


def read_categories(raw):
    options = parse_json(raw)["categories"]
    check(isinstance(options, list) and bool(options), "No categories configured.")
    rows = {}
    for category in options:
        identifier = category["category_id"]
        check(isinstance(identifier, str) and CATEGORY.fullmatch(identifier) and identifier not in rows,
              "Invalid or duplicate category ID.")
        for field in ("path_zh", "path_en"):
            check(string_list(category[field]), f"Invalid {field}.")
        for field in ("aliases_zh", "aliases_en"):
            check(string_list(category[field], allow_empty=True), f"Invalid {field}.")
        for field in ("name_zh", "name_en"):
            check(isinstance(category[field], str) and bool(category[field].strip()), f"Invalid {field}.")
        rows[identifier] = category
    return rows


@dataclass(frozen=True)
class Catalog:
    products: dict
    categories: dict
    provenance: dict
    category_counts: dict


def load_catalog(assets=ROOT / "assets"):
    try:
        manifest = parse_json(bounded_bytes(assets / "manifest.json", 65536))
        version = manifest["catalog_version"]
        check(isinstance(version, str) and re.fullmatch(r"\d{4}\.\d{2}\.\d+", version, re.ASCII),
              "Invalid catalog version.")
        check(manifest["schema_version"] == "1.0" and manifest["data_mode"] == "synthetic"
              and manifest["currency"] == "USD", "Unsupported catalog schema or data mode.")
        files = {}
        for name in ("categories.json", "products.jsonl"):
            raw = bounded_bytes(assets / name)
            check(hashlib.sha256(raw).hexdigest() == manifest["files"][name], f"Hash differs: {name}.")
            files[name] = raw
        categories = read_categories(files["categories.json"])
        products = read_products(files["products.jsonl"], categories, version)
        counts = dict(Counter(item["category_id"] for item in products.values()))
        check(len(products) == manifest["product_count"] and len(categories) == manifest["category_count"]
              and len(counts) == len(categories), "Catalog counts differ from manifest.")
        provenance = {
            "catalog_version": version, "data_mode": "synthetic", "currency": "USD",
            "product_count": len(products), "category_count": len(categories),
            "catalog_sha256": manifest["files"]["products.jsonl"],
            "categories_sha256": manifest["files"]["categories.json"],
        }
        return Catalog(products, categories, provenance, counts)
    except (OSError, ValueError, KeyError, TypeError, OverflowError) as exc:
        raise CatalogError(f"Could not load the catalog: {exc}") from exc
