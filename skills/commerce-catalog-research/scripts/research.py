"""Run category-neutral search, filtering, and product comparison on the catalog."""
from __future__ import annotations

import re
from typing import Any

from catalog import AVAILABLE, Catalog, FIELD, ID, normalize

SKILL_VERSION = "1.0.0"
LABEL = "模拟商品 · 演示价格与库存"
ERROR_STATES = {
    "invalid_request", "invalid_budget", "unsupported_currency",
    "duplicate_product_ids", "invalid_product_id", "unknown_product_id",
    "unsupported_category", "dataset_unavailable", "invalid_product_data",
}
REQUEST_FIELDS = {
    "intent", "query", "query_language", "category_id", "budget", "availability_filter",
    "product_ids", "requested_fields", "required_attributes", "fixture_ref", "options",
}
SORTS = {"unspecified", "relevance", "price_asc", "price_desc"}
LISTING_FIELDS = {
    "name_zh", "name_en", "category_id", "price_minor", "availability", "sales_unit", "set_count",
}


class RequestError(ValueError):
    def __init__(self, code, message, **details):
        super().__init__(message)
        self.code = code
        self.details = details


def envelope(status, catalog=None, *, data=None, error=None):
    return {
        "schema_version": "1.0", "skill_version": SKILL_VERSION, "tool": "catalog_research",
        "status": status, "data_mode": "synthetic", "display_label": LABEL,
        "data": data if data is not None else {}, "error": error,
        "provenance": catalog.provenance if catalog else None,
    }


def error_response(error, catalog=None):
    return envelope(error.code, catalog, data={"result_count": 0, **error.details},
                    error={"code": error.code, "message": str(error)})


def fail(message):
    raise RequestError("invalid_request", message)


def optional_string(value, field, size=160):
    if value is None:
        return None
    if not isinstance(value, str) or not value.strip() or len(value) > size:
        fail(f"{field} must be a non-empty string of at most {size} characters.")
    return value.strip()


def distinct_fields(value, label):
    if not isinstance(value, list) or len(value) > 24 or not all(
        isinstance(field, str) and FIELD.fullmatch(field) for field in value
    ):
        fail(f"{label} must be an array of up to 24 valid field names.")
    if len(set(value)) != len(value):
        fail(f"{label} must contain distinct fields.")
    return value


def parse_budget(value):
    if value is None:
        return None, None
    if not isinstance(value, dict) or set(value) - {"min_minor", "max_minor", "currency"}:
        raise RequestError("invalid_budget", "Budget must supply cents bounds and currency.")
    currency = value.get("currency")
    if not isinstance(currency, str) or currency != "USD":
        raise RequestError("unsupported_currency", "The synthetic catalog uses USD.")
    low, high = value.get("min_minor"), value.get("max_minor")
    if any(bound is not None and (type(bound) is not int or not 0 <= bound <= 10**12)
           for bound in (low, high)) or (low is not None and high is not None and low > high):
        raise RequestError("invalid_budget", "Use nonnegative integer cents and min_minor <= max_minor.")
    return low, high


def parse_options(options):
    if not isinstance(options, dict) or set(options) - {"sort", "limit", "offset"}:
        fail("Use the supported options: sort, limit and offset.")
    order = options.get("sort", "unspecified")
    limit = options.get("limit", 30)
    offset = options.get("offset", 0)
    if not isinstance(order, str) or order not in SORTS:
        fail("Unsupported sort mode.")
    if type(limit) is not int or not 1 <= limit <= 50 or type(offset) is not int or offset < 0:
        fail("Use limit 1–50 and a nonnegative offset.")
    return order, limit, offset


def category_terms(category):
    return [category["name_zh"], category["name_en"], *category["aliases_zh"], *category["aliases_en"]]


def phrase_matches(query, text):
    if query.isascii():
        return bool(re.search(r"(?<![a-z0-9])" + re.escape(query) + r"(?![a-z0-9])", text))
    return query in text


def find_products(request, catalog):
    query = optional_string(request.get("query"), "query")
    category_id = optional_string(request.get("category_id"), "category_id")
    if query is None and category_id is None:
        fail("Provide a keyword or a category; use list_categories to inspect coverage.")
    if category_id is not None and category_id not in catalog.categories:
        raise RequestError("unsupported_category", "Category is outside the current synthetic catalog.",
                           unknown_category_id=category_id)
    low, high = parse_budget(request.get("budget"))
    availability = request.get("availability_filter")
    if availability is not None and (
        not isinstance(availability, list) or not 1 <= len(availability) <= len(AVAILABLE)
        or not all(isinstance(flag, str) and flag in AVAILABLE for flag in availability)
        or len(set(availability)) != len(availability)
    ):
        fail("availability_filter must contain distinct supported stock states.")
    required = distinct_fields(request.get("required_attributes", []), "required_attributes")
    order, limit, offset = parse_options(request.get("options", {}))
    keyword = normalize(query) if query else None
    alias_matches = {
        cid for cid, c in catalog.categories.items()
        if keyword and keyword in {normalize(term) for term in category_terms(c)}
    }
    matches = []
    for row in catalog.products.values():
        cat = row["category_id"]
        if category_id is not None and cat != category_id:
            continue
        if alias_matches and cat not in alias_matches:
            continue
        score = keyword_score(keyword, row, bool(alias_matches))
        if score <= 0 or not matches_filters(row, low, high, availability, required):
            continue
        matches.append((score, row))
    matches.sort(key=lambda pair: ranking_key(pair, order))
    page = [result_card(row) for _, row in matches[offset:offset + limit]]
    status = "ok" if matches else "no_match"
    return envelope(status, catalog, data={
        "products": page, "result_count": len(page), "total_matches": len(matches),
        "limit": limit, "offset": offset, "has_more": offset + len(page) < len(matches) and bool(page),
    })


def keyword_score(keyword, row, matched_category):
    if not keyword or matched_category:
        return 1
    groups = (
        (5, [row["name_zh"], row["name_en"]]),
        (3, row["keywords"]),
        (2, [str(attr["value"]) for attr in row["attributes"] if isinstance(attr["value"], str)]),
    )
    return max((score for score, group in groups
                if any(phrase_matches(keyword, normalize(text)) for text in group)), default=0)


def matches_filters(row, low, high, availability, required):
    price = row["price_minor"]
    if low is not None or high is not None:
        if price is None or (low is not None and price < low) or (high is not None and price > high):
            return False
    if availability is not None and row["availability"] not in availability:
        return False
    return all(access_field(row, field)["state"] == "present" for field in required)


def ranking_key(pair, order):
    score, row = pair
    price = row["price_minor"]
    if order in {"price_asc", "price_desc"}:
        multiplier = 1 if order == "price_asc" else -1
        return price is None, (price or 0) * multiplier, row["product_id"]
    return -score, row["product_id"]


def result_card(row):
    fields = ("product_id", "name_zh", "name_en", "category_id", "category_path", "price_minor",
              "currency", "availability", "sales_unit", "attributes", "source_ref", "data_mode")
    output = {field: row[field] for field in fields}
    if "set_count" in row:
        output["set_count"] = row["set_count"]
    return output


def access_field(row, field):
    if field in LISTING_FIELDS:
        value = row.get(field)
        if value is not None:
            return {"state": "present", "value": value, "unit": "USD cent" if field == "price_minor" else None}
        return {"state": "missing"}
    for attr in row["attributes"]:
        if attr["key"] == field:
            return {"state": "present", "value": attr["value"], "unit": attr["unit"]}
    return {"state": "missing"}


def unit_price(row):
    price = row["price_minor"]
    result = {"total_price_minor": price, "unit_price_minor": None}
    if price is None:
        return {**result, "state": "not_comparable", "reason": "price_missing"}
    if row["sales_unit"] == "unknown":
        return {**result, "state": "not_comparable", "reason": "sales_unit_unknown"}
    if row["sales_unit"] == "single":
        return {**result, "state": "comparable", "basis": "single_item", "unit_price_minor": price}
    count = row["set_count"]
    if price % count:
        return {**result, "state": "not_comparable", "reason": "nonintegral_unit_price", "set_count": count}
    return {**result, "state": "comparable", "basis": "per_set_piece",
            "set_count": count, "unit_price_minor": price // count}


def value_kind(value):
    return "number" if type(value) in (int, float) else type(value).__name__


def compatible(values):
    return all(item["state"] == "present" for item in values) and len({
        (item["unit"], value_kind(item["value"])) for item in values
    }) == 1


def compared_rows(request, catalog):
    values = request.get("product_ids")
    if not isinstance(values, list) or not 2 <= len(values) <= 3:
        raise RequestError("invalid_product_id", "Provide 2 or 3 product IDs.")
    if not all(isinstance(item, str) and ID.fullmatch(item.strip().upper()) for item in values):
        raise RequestError("invalid_product_id", "Invalid SIM product ID.")
    ids = [item.strip().upper() for item in values]
    if len(set(ids)) != len(ids):
        raise RequestError("duplicate_product_ids", "Provide distinct product IDs.")
    missing = [pid for pid in ids if pid not in catalog.products]
    if missing:
        raise RequestError("unknown_product_id", "Some product IDs are outside this catalog.",
                           missing_product_ids=missing)
    return [catalog.products[pid] for pid in ids]


def compare_products(request, catalog):
    rows = compared_rows(request, catalog)
    ids = [row["product_id"] for row in rows]
    requested = distinct_fields(request.get("requested_fields", []), "requested_fields")
    required = distinct_fields(request.get("required_attributes", []), "required_attributes")
    if not requested:
        common_keys = set.intersection(*({attr["key"] for attr in row["attributes"]} for row in rows))
        requested = ["price_minor", "sales_unit", *sorted(common_keys)[:12]]
    fields = list(dict.fromkeys([*requested, *required]))
    access = {row["product_id"]: {field: access_field(row, field) for field in fields} for row in rows}
    common = [field for field in fields if compatible([access[pid][field] for pid in ids])]
    insufficient = [field for field in required if field not in common]
    if insufficient:
        return envelope("insufficient_product_data", catalog, data={
            "result_count": 0, "compared_product_ids": ids, "insufficient_fields": insufficient,
        })
    missing = {
        pid: [field for field in fields if access[pid][field]["state"] == "missing"]
        for pid in ids
    }
    missing = {pid: fields for pid, fields in missing.items() if fields}
    prices = {row["product_id"]: unit_price(row) for row in rows}
    normalized = {
        pid: price["unit_price_minor"] for pid, price in prices.items()
        if price["state"] == "comparable"
    }
    all_prices = len(normalized) == len(ids)
    comparable = "not_comparable"
    if all_prices:
        comparable = "direct" if all(row["sales_unit"] == "single" for row in rows) else "requires_unit_normalization"
    status = "partial" if missing or not all_prices or len(common) != len(fields) else "ok"
    return envelope(status, catalog, data={
        "result_count": len(ids), "compared_product_ids": ids, "products": [result_card(row) for row in rows],
        "requested_fields": requested, "common_comparable_fields": common, "missing_fields": missing,
        "field_access": access,
        "price_comparability": {"total_price": comparable,
                                "unit_price": "comparable" if all_prices else "not_comparable",
                                "normalized_unit_prices_minor": normalized, "per_product": prices},
    })


def execute(request: Any, catalog: Catalog):
    try:
        if not isinstance(request, dict) or set(request) - REQUEST_FIELDS:
            fail("Expected a JSON object with supported request fields.")
        if request.get("fixture_ref") is not None:
            fail("Fixture paths are for local acceptance only.")
        intent = request.get("intent")
        if intent in ("search", "select"):
            return find_products(request, catalog)
        if intent == "compare":
            return compare_products(request, catalog)
        if intent == "list_categories":
            return envelope("ok", catalog, data={
                "categories": [{**row, "product_count": catalog.category_counts[cid]}
                               for cid, row in catalog.categories.items()],
            })
        if intent == "self_check":
            return envelope("ok", catalog, data={"product_count": len(catalog.products),
                                                "category_count": len(catalog.categories)})
        fail("Supported intents: search, select, compare, list_categories and self_check.")
    except RequestError as exc:
        return error_response(exc, catalog)
