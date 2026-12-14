"""Exercise comparison status, provenance and price basis through the CLI."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from compare_products import compare
from recommend_products import ToolError

ROOT = Path(__file__).resolve().parents[1]
MOVNO = 'B09Z2CNHCS'
MYGIFT = 'B0982NMFNY'


def invoke(request):
    process = subprocess.run(
        [sys.executable, '-B', str(ROOT / 'scripts/compare_products.py')],
        input=json.dumps(request), capture_output=True, text=True, encoding='utf-8',
        cwd=tempfile.gettempdir(), timeout=10,
    )
    if process.stderr:
        raise AssertionError(process.stderr)
    return process.returncode, json.loads(process.stdout)


class CompareAcceptance(unittest.TestCase):
    def test_order_normalization_source_and_different_price_bases(self):
        code, response = invoke({'product_ids': [' b0982nmfny ', MOVNO, 'B091NJTB57']})
        self.assertEqual((code, response['status'], response['skill_version']), (0, 'ok', '1.1.1'))
        items = response['data']['products']
        self.assertEqual([row['product_id'] for row in items], [MYGIFT, MOVNO, 'B091NJTB57'])
        self.assertEqual((items[0]['price_basis'], items[0]['source']['line']),
                         ('sale_unit_unconfirmed', 2797))
        self.assertIn('sale_unit_not_verified', items[0]['warnings'])
        self.assertEqual((items[1]['price'], items[1]['price_basis'], items[1]['set_count_from_title']),
                         (32.99, 'whole_set', 2))
        self.assertIn('price_is_for_listing_set_not_each_vase', items[1]['warnings'])

    def test_missing_price_remains_null(self):
        code, response = invoke({'product_ids': [MOVNO, 'B09FPPKWRV']})
        self.assertEqual((code, response['status']), (0, 'ok'))
        row = response['data']['products'][1]
        self.assertIsNone(row['price'])
        self.assertEqual(row['price_basis'], 'unavailable')
        self.assertIn('historical_listing_price_missing', row['warnings'])

    def test_unknown_excluded_and_category_review_are_not_compared(self):
        for item, cleaning_status in [
            ('B0B513Z82M', 'excluded_from_vase_selection'),
            ('B08QXFJCPP', 'needs_category_review'),
        ]:
            with self.subTest(item=item):
                code, response = invoke({'product_ids': [MOVNO, 'AAAAAAAAAA', item]})
                self.assertEqual((code, response['status']), (0, 'insufficient_data'))
                self.assertEqual(response['data']['missing_product_ids'], ['AAAAAAAAAA'])
                self.assertNotIn('products', response['data'])
                rejected = response['data']['unconfirmed_products'][0]
                self.assertEqual((rejected['product_id'], rejected['cleaning_status']),
                                 (item, cleaning_status))
                self.assertGreater(rejected['source']['line'], 0)

    def test_invalid_input(self):
        for request in [
            {'product_ids': [MOVNO, MOVNO.lower()]}, {'product_ids': [MOVNO]},
            {'product_ids': [MOVNO, 'KAAAAAAAAA']},
            {'product_ids': [MOVNO, MYGIFT], 'extra': True},
        ]:
            with self.subTest(request=request):
                code, response = invoke(request)
                self.assertEqual((code, response['status']), (2, 'error'))
                self.assertEqual(response['error']['code'], 'INVALID_INPUT')

    def test_incompatible_catalog_row_fails_as_data_error(self):
        products = [{'product_id': item, 'cleaning_status': 'retained_candidate'}
                    for item in [MOVNO, MYGIFT]]
        with patch('compare_products.load_catalog', return_value=(products, {})):
            with self.assertRaises(ToolError) as error:
                compare({'product_ids': [MOVNO, MYGIFT]})
        self.assertEqual(error.exception.code, 'DATASET_UNAVAILABLE')


if __name__ == '__main__':
    unittest.main()
