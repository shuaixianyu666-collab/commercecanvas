"""Compare explicitly selected products from the historical vase sample."""
import math
import re
import sys

from recommend_products import ToolError, load_catalog, main
from selection_core import product_warnings

SKILL_VERSION = '1.1.1'
PRODUCT_ID = re.compile(r'[A-Za-z0-9]{10}')
FIELDS = (
    'product_id', 'name', 'price', 'currency', 'price_type', 'sale_unit',
    'set_count_from_title', 'material_evidence', 'tabletop_evidence',
    'minimalist_evidence', 'quality_flags', 'source',
)


def envelope(status, request=None, data=None, provenance=None, error=None):
    return {'schema_version': '1.0', 'skill_version': SKILL_VERSION,
            'tool': 'compare_products', 'status': status, 'request': request,
            'data': data, 'provenance': provenance, 'error': error}


def normalize_request(request):
    if not isinstance(request, dict) or set(request) != {'product_ids'}:
        raise ToolError('INVALID_INPUT', 'Request must contain only product_ids.')
    values = request['product_ids']
    if not isinstance(values, list) or not 2 <= len(values) <= 3:
        raise ToolError('INVALID_INPUT', 'Provide 2 or 3 distinct product IDs.')
    ids = []
    for value in values:
        if not isinstance(value, str) or not PRODUCT_ID.fullmatch(value.strip()):
            raise ToolError('INVALID_INPUT', 'Product IDs must contain 10 ASCII letters or digits.')
        ids.append(value.strip().upper())
    if len(set(ids)) != len(ids):
        raise ToolError('INVALID_INPUT', 'Product IDs must be distinct after normalization.')
    return {'product_ids': ids}


def comparison_row(product):
    row = {field: product[field] for field in FIELDS}
    price = row['price']
    if price is not None and (
        type(price) not in (int, float) or not math.isfinite(price) or price < 0
    ):
        raise ValueError('Invalid catalog price.')
    if row['currency'] != 'USD' or row['price_type'] != 'historical_listing_price':
        raise ValueError('Invalid historical price metadata.')
    basis_by_unit = {'single': 'single_item', 'set': 'whole_set',
                     'not_verified': 'sale_unit_unconfirmed'}
    basis = basis_by_unit[row['sale_unit']]
    warnings = product_warnings(product)
    if price is None:
        warnings.append('historical_listing_price_missing')
    if not row['material_evidence']:
        warnings.append('ceramic_material_evidence_missing')
    if not row['tabletop_evidence']:
        warnings.append('tabletop_evidence_missing')
    return {**row, 'price_basis': basis if price is not None else 'unavailable',
            'warnings': list(dict.fromkeys(warnings))}


def compare(request):
    normalized = normalize_request(request)
    ids = normalized['product_ids']
    products, provenance = load_catalog()
    try:
        by_id = {product['product_id']: product for product in products}
        missing = [item for item in ids if item not in by_id]
        unresolved = [
            {'product_id': item, 'cleaning_status': by_id[item]['cleaning_status'],
             'source': by_id[item]['source']}
            for item in ids if item in by_id
            and by_id[item]['cleaning_status'] != 'retained_candidate'
        ]
        if missing or unresolved:
            return envelope('insufficient_data', normalized, {
                'missing_product_ids': missing, 'unconfirmed_products': unresolved,
            }, provenance)
        rows = [comparison_row(by_id[item]) for item in ids]
    except (KeyError, TypeError, ValueError, OverflowError) as error:
        raise ToolError('DATASET_UNAVAILABLE', 'Catalog does not match the comparison contract.') from error
    return envelope('ok', normalized, {
        'products': rows,
        'limitations': [
            'Historical listing prices only; set prices are for the whole listing.',
            'Empty evidence or null values mean unconfirmed.',
            'Do not calculate unit prices or infer current price, shipping, sales, profit or market ranking.',
        ],
    }, provenance)


if __name__ == '__main__':
    sys.exit(main(compare, envelope, description=__doc__))
