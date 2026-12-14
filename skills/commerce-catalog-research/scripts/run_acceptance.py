"""Run the original delivery's independently specified catalog acceptance cases."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import sys

from catalog import CatalogError, ROOT, load_catalog, read_products
from research import RequestError, error_response, execute

EVAL = ROOT / "evaluation"
FIXTURES = {
    "duplicate_ids.jsonl", "incomplete_set.jsonl", "malformed.jsonl",
    "missing_required.jsonl", "negative_price.jsonl", "wrong_types.jsonl",
}
DIRECT = {
    "common_comparable_fields", "compared_product_ids", "field_access", "insufficient_fields",
    "missing_fields", "price_comparability", "requested_fields", "result_count", "unknown_category_id",
}
OTHER = {
    "all_results", "allowed_category_ids", "checks_zh", "error_code",
    "excluded_product_ids", "min_results", "order", "required_product_ids",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_file(path, expected):
    raw = path.read_bytes()
    require(len(raw) == expected["bytes"], f"{path.name}: byte count mismatch")
    require(hashlib.sha256(raw).hexdigest() == expected["sha256"], f"{path.name}: hash mismatch")
    return raw


def read_suite():
    raw_manifest = (EVAL / "source-manifest.json").read_bytes()
    runtime = json.loads((ROOT / "assets" / "manifest.json").read_bytes())
    require(hashlib.sha256(raw_manifest).hexdigest() == runtime["source_manifest_sha256"],
            "Original manifest does not match the imported runtime manifest")
    files = json.loads(raw_manifest)["files"]
    raw = verify_file(EVAL / "eval_cases.jsonl", files["eval_cases.jsonl"])
    fixtures = {}
    for name in sorted(FIXTURES):
        rel = f"invalid_fixtures/{name}"
        fixtures[rel] = verify_file(EVAL / rel, files[rel])
    cases = [json.loads(line) for line in raw.splitlines()]
    require(len(cases) == len({c["case_id"] for c in cases}) == 60, "Expected 60 unique cases")
    require(Counter(c["split"] for c in cases) == {"development": 56, "holdout": 4}, "Wrong split")
    return cases, fixtures


def validate_fixture(raw, catalog):
    # Same product validator as the live catalog loader, never a cloud request.
    try:
        read_products(raw, catalog.categories, catalog.provenance["catalog_version"])
    except CatalogError as exc:
        return error_response(RequestError("invalid_product_data", str(exc)), catalog)
    raise ValueError("Invalid fixture was accepted")


def check_rows(rows, rules):
    require(not set(rules) - {"category_id", "availability_in", "null_price_excluded", "price_minor"},
            "Unrecognized all_results condition")
    bounds = rules.get("price_minor", {})
    require(not set(bounds) - {"min", "max", "include_min", "include_max"}, "Unrecognized budget condition")
    for row in rows:
        pid, price = row["product_id"], row["price_minor"]
        if "category_id" in rules:
            require(row["category_id"] == rules["category_id"], f"{pid}: wrong category")
        if "availability_in" in rules:
            require(row["availability"] in rules["availability_in"], f"{pid}: wrong availability")
        if rules.get("null_price_excluded"):
            require(price is not None, f"{pid}: price is missing")
        if "min" in bounds:
            require(type(price) is int and (price >= bounds["min"] if bounds["include_min"]
                                             else price > bounds["min"]), f"{pid}: below budget")
        if "max" in bounds:
            require(type(price) is int and (price <= bounds["max"] if bounds["include_max"]
                                             else price < bounds["max"]), f"{pid}: above budget")


def check_case(case, response, catalog):
    want = case["expected"]
    require(not set(want) - (DIRECT | OTHER), "Unrecognized assertion key")
    require(response["status"] == case["expected_status"],
            f"status: {response['status']} != {case['expected_status']}")
    require(response["data_mode"] == "synthetic" and response["provenance"] == catalog.provenance,
            "Missing or wrong source identification")
    data = response["data"]
    for key in DIRECT & want.keys():
        require(data.get(key) == want[key], f"{key}: {data.get(key)!r} != {want[key]!r}")
    if "error_code" in want:
        require((response["error"] or {}).get("code") == want["error_code"], "Incorrect error code")
    rows = data.get("products", [])
    ids = [row["product_id"] for row in rows]
    require(len(ids) == len(set(ids)), "Duplicate results")
    for row in rows:
        original = catalog.products[row["product_id"]]
        require(row["data_mode"] == "synthetic" and row["source_ref"] == original["source_ref"],
                "Wrong source reference")
    require(set(want.get("required_product_ids", [])) <= set(ids), f"Required IDs absent in {ids}")
    require(not set(want.get("excluded_product_ids", [])) & set(ids), "Excluded ID returned")
    require(len(rows) >= want.get("min_results", 0), "Too few results")
    if "allowed_category_ids" in want:
        require({row["category_id"] for row in rows} <= set(want["allowed_category_ids"]),
                "Unexpected category returned")
    order = want.get("order", "unspecified")
    require(order in {"unspecified", "input_order"}, "Unrecognized order")
    if order == "input_order":
        require(ids == case["input"]["product_ids"], f"Wrong order: {ids}")
    check_rows(rows, want.get("all_results", {}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--split", choices=("development", "holdout", "all"), default="all")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    cases, fixtures = read_suite()
    catalog = load_catalog()
    records = []
    for case in cases:
        if args.split != "all" and case["split"] != args.split:
            continue
        record = {key: case[key] for key in ("case_id", "suite", "split", "expected_status")}
        try:
            request = case["input"]
            fixture = request.get("fixture_ref")
            response = validate_fixture(fixtures[fixture], catalog) if fixture else execute(request, catalog)
            record["actual_status"] = response["status"]
            check_case(case, response, catalog)
            record["passed"] = True
        except (KeyError, ValueError) as exc:
            record.update(passed=False, failure=str(exc))
            print(f"FAIL {case['case_id']}: {exc}", file=sys.stderr)
        records.append(record)
    fixture_results = []
    for path, raw in fixtures.items():
        try:
            response = validate_fixture(raw, catalog)
            fixture_results.append({"path": path, "passed": True, "reason": response["error"]["message"]})
        except ValueError as exc:
            fixture_results.append({"path": path, "passed": False, "reason": str(exc)})
            print(f"FAIL {path}: {exc}", file=sys.stderr)
    passed = sum(item["passed"] for item in records)
    passed_fixtures = sum(item["passed"] for item in fixture_results)
    print(f"Catalog acceptance ({args.split}): {passed}/{len(records)}; "
          f"invalid fixtures rejected: {passed_fixtures}/{len(fixtures)}")
    if args.report:
        report = {"scope": "local tool and data acceptance", "catalog": catalog.provenance,
                  "split": args.split, "passed": passed, "total": len(records),
                  "cases": records, "fixture_results": fixture_results}
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n",
                               encoding="utf-8", newline="\n")
    return int(passed != len(records) or passed_fixtures != len(fixtures))


if __name__ == "__main__":
    sys.exit(main())
