"""Read one JSON request from stdin or a request file; return one JSON object."""
import argparse
import json
from pathlib import Path
import sys

from catalog import CatalogError, bounded_bytes, load_catalog, parse_json
from research import ERROR_STATES, RequestError, error_response, execute

MAX_REQUEST_BYTES = 16384


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise RequestError("invalid_request", message)


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = Parser(description=__doc__)
    parser.add_argument("--request-file", type=Path, help="Use a UTF-8 JSON file; default is stdin.")
    parser.add_argument("--self-check", action="store_true", help="Validate and describe the bundled catalog.")
    try:
        args = parser.parse_args()
        if args.self_check and args.request_file:
            raise RequestError("invalid_request", "Choose --self-check or --request-file.")
        if args.self_check:
            request = {"intent": "self_check"}
        else:
            content = (bounded_bytes(args.request_file, MAX_REQUEST_BYTES) if args.request_file
                       else sys.stdin.buffer.read(MAX_REQUEST_BYTES + 1))
            if len(content) > MAX_REQUEST_BYTES:
                raise RequestError("invalid_request", "Request exceeds 16 KiB.")
            request = parse_json(content.decode("utf-8-sig"))
    except (OSError, ValueError, RecursionError) as exc:
        error = exc if isinstance(exc, RequestError) else RequestError("invalid_request", str(exc))
        result = error_response(error)
    else:
        try:
            result = execute(request, load_catalog())
        except CatalogError as exc:
            result = error_response(RequestError("dataset_unavailable", str(exc)))
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
    if result["status"] == "dataset_unavailable":
        return 3
    return 2 if result["status"] in ERROR_STATES else 0


if __name__ == "__main__":
    sys.exit(main())
