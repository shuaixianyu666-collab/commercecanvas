"""JSON-in/JSON-out tool entrypoint. Python 3.10+, standard library only."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import sys

from selection_core import select_products

ROOT = Path(__file__).resolve().parents[1]
MAX_REQUEST_BYTES = 16384
SUPPORTED = {'category': 'vase', 'material_family': 'ceramic',
             'usage': 'tabletop', 'currency': 'USD'}
DEFAULTS = {'limit': 3, 'prefer_minimalist': True, 'allow_sets': True}


class ToolError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def reject_constant(value):
    raise ValueError('Non-finite JSON number: ' + value)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate JSON key: ' + key)
        result[key] = value
    return result


def parse_json(content):
    return json.loads(content, parse_constant=reject_constant, object_pairs_hook=unique_object)


def validate_request(request):
    if not isinstance(request, dict):
        raise ToolError('INVALID_INPUT', 'Request must be a JSON object.')
    allowed = set(SUPPORTED) | set(DEFAULTS) | {'min_price', 'max_price'}
    required = set(SUPPORTED) | {'min_price', 'max_price'}
    if set(request) - allowed or required - set(request):
        raise ToolError('INVALID_INPUT', 'Missing required fields or unknown request fields.')
    for key, value in SUPPORTED.items():
        if not isinstance(request[key], str):
            raise ToolError('INVALID_INPUT', key + ' must be a string.')
        if request[key] != value:
            raise ToolError('UNSUPPORTED_REQUEST', key + ' currently supports only ' + value + '.')
    for key in ('min_price', 'max_price'):
        value = request[key]
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ToolError('INVALID_INPUT', key + ' must be a number.')
        if not math.isfinite(value) or value < 0:
            raise ToolError('INVALID_INPUT', key + ' must be finite and nonnegative.')
    if request['max_price'] < request['min_price']:
        raise ToolError('INVALID_INPUT', 'max_price must be at least min_price.')
    normalized = {**DEFAULTS, **request}
    limit = normalized['limit']
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 3:
        raise ToolError('INVALID_INPUT', 'limit must be an integer between 1 and 3.')
    for key in ('prefer_minimalist', 'allow_sets'):
        if not isinstance(normalized[key], bool):
            raise ToolError('INVALID_INPUT', key + ' must be a boolean.')
    return normalized


def envelope(status, request=None, data=None, provenance=None, error=None):
    return {'schema_version': '1.0', 'tool': 'recommend_products', 'status': status,
            'request': request, 'data': data, 'provenance': provenance, 'error': error}


def load_catalog():
    try:
        content = (ROOT / 'assets' / 'products.json').read_bytes()
        manifest = parse_json((ROOT / 'assets' / 'manifest.json').read_text(encoding='utf-8'))
        digest = hashlib.sha256(content).hexdigest()
        if digest != manifest['catalog_sha256']:
            raise ValueError('Catalog digest mismatch')
        catalog = parse_json(content.decode('utf-8'))
        products = catalog['products']
        if len(products) != manifest['record_count']:
            raise ValueError('Catalog record count mismatch')
        ids = set()
        for product in products:
            if not product['product_id'] or product['product_id'] in ids:
                raise ValueError('Duplicate or missing product ID')
            ids.add(product['product_id'])
        return products, {key: manifest[key] for key in [
            'dataset', 'dataset_url', 'snapshot_id', 'catalog_sha256', 'record_count',
            'data_mode', 'sampling', 'source_integrity',
        ]}
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise ToolError('DATASET_UNAVAILABLE', 'Local catalog is missing, damaged or incompatible.') from error


def run(request):
    normalized = validate_request(request)
    products, provenance = load_catalog()
    try:
        result = select_products(products, normalized['min_price'], normalized['max_price'],
                                 normalized['limit'], normalized['prefer_minimalist'],
                                 normalized['allow_sets'])
    except (ValueError, KeyError, TypeError) as error:
        raise ToolError('DATASET_UNAVAILABLE', 'Catalog does not match the selection contract.') from error
    return envelope(result['status'], normalized, result, provenance)


class JsonArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        raise ToolError('INVALID_INPUT', message)


def main(handler=run, make_envelope=envelope, description=__doc__):
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    parser = JsonArgumentParser(description=description)
    parser.add_argument('--request-file', type=Path, help='Read JSON from a file; otherwise use stdin.')
    code = 0
    try:
        args = parser.parse_args()
        if args.request_file:
            with args.request_file.open('rb') as stream:
                content = stream.read(MAX_REQUEST_BYTES + 1)
        else:
            content = sys.stdin.buffer.read(MAX_REQUEST_BYTES + 1)
        if len(content) > MAX_REQUEST_BYTES:
            raise ToolError('INVALID_INPUT', 'Request exceeds 16 KiB.')
        request = parse_json(content.decode('utf-8-sig'))
        response = handler(request)
    except ToolError as error:
        code = 3 if error.code == 'DATASET_UNAVAILABLE' else 2
        response = make_envelope('error', error={'code': error.code, 'message': str(error)})
    except (ValueError, UnicodeError, OSError, OverflowError):
        code = 2
        response = make_envelope('error', error={'code': 'INVALID_INPUT',
                                           'message': 'Cannot read a valid UTF-8 JSON request.'})
    print(json.dumps(response, ensure_ascii=False, allow_nan=False))
    return code


if __name__ == '__main__':
    sys.exit(main())
