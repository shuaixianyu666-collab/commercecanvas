"""Select historical vase candidates with explicit evidence and an audit trail."""
import argparse
import hashlib
import json
import math
from datetime import datetime, timezone
from pathlib import Path


REVIEW_FLAGS = {
    'wall_decor_title_and_tabletop_details_need_review',
    'multiple_pieces_without_explicit_set_title',
    'missing_or_duplicate_id',
}


def product_warnings(item):
    warnings = list(item.get('quality_flags', []))
    if not item.get('minimalist_evidence'):
        warnings.append('minimalist_style_not_confirmed')
    if item.get('sale_unit') == 'set':
        warnings.append('price_is_for_listing_set_not_each_vase')
    elif item.get('sale_unit') == 'not_verified':
        warnings.append('sale_unit_not_verified')
    return warnings


def select_products(products, min_price=15, max_price=40, limit=3, prefer_minimalist=True, allow_sets=True):
    if not all(math.isfinite(v) for v in [min_price, max_price]):
        raise ValueError('Price bounds must be finite')
    if min_price < 0 or max_price < min_price or not 1 <= limit <= 3:
        raise ValueError('Require 0 <= min_price <= max_price and 1 <= limit <= 3')
    eligible = []
    audit = []
    for item in products:
        reasons = []
        if item['cleaning_status'] != 'retained_candidate':
            reasons.append('category_or_identity_not_confirmed')
        price = item.get('price')
        valid_price = isinstance(price, (int, float)) and not isinstance(price, bool) and math.isfinite(price)
        if not valid_price:
            reasons.append('price_missing_or_invalid')
        elif not min_price <= price <= max_price:
            reasons.append('price_outside_range')
        if item.get('currency') != 'USD':
            reasons.append('currency_not_usd')
        if not item.get('material_evidence'):
            reasons.append('ceramic_material_evidence_missing')
        if not item.get('tabletop_evidence'):
            reasons.append('tabletop_evidence_missing')
        if not allow_sets and item.get('sale_unit') != 'single':
            reasons.append('single_sale_unit_not_confirmed')
        blocking = sorted(REVIEW_FLAGS.intersection(item.get('quality_flags', [])))
        reasons.extend(blocking)
        audit.append({'product_id': item['product_id'], 'eligible': not reasons,
                      'reasons': reasons})
        if not reasons:
            eligible.append(item)

    # Minimalist is a preference, not a hard requirement. Listing price is a
    # deterministic tie-breaker, not a unit-price or value-for-money comparison.
    eligible.sort(key=lambda item: (
        prefer_minimalist and not bool(item.get('minimalist_evidence')), item['price'], item['product_id']))
    recommendations = []
    for rank, item in enumerate(eligible[:limit], 1):
        warnings = product_warnings(item)
        recommendations.append({
            'rank': rank,
            **{key: item.get(key) for key in [
                'product_id', 'name', 'price', 'currency', 'price_type',
                'sale_unit', 'set_count_from_title', 'material_evidence',
                'tabletop_evidence', 'minimalist_evidence', 'source',
            ]},
            'warnings': warnings,
            'data_mode': 'historical_dataset',
            'image_usage': 'not_verified',
        })
    return {
        'status': 'ok' if recommendations else 'no_match',
        'criteria': {'min_price': min_price, 'max_price': max_price, 'currency': 'USD',
                     'category': 'vase', 'material_family': 'ceramic_including_porcelain_stoneware',
                     'usage': 'tabletop_or_countertop', 'limit': limit,
                     'minimalist': 'preferred_not_required' if prefer_minimalist else 'no_preference', 'sets_allowed': allow_sets},
        'ranking': (['explicit_minimalist_evidence_first'] if prefer_minimalist else []) +
                   ['listing_price_ascending_tiebreaker_not_unit_value', 'product_id'],
        'input_count': len(products), 'eligible_count': len(eligible),
        'selected_count': len(recommendations),
        'recommendations': recommendations, 'audit': audit,
    }
