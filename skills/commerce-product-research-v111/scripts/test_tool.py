"""Offline acceptance tests, using the packaged real sample and isolated copies."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from recommend_products import run, ToolError

ROOT = Path(__file__).resolve().parents[1]
BASE = json.loads((ROOT / 'assets/example-request.json').read_text(encoding='utf-8'))


def invoke(request=None, payload=None, root=ROOT):
    if payload is None:
        payload = json.dumps(BASE if request is None else request)
    process = subprocess.run(
        [sys.executable, '-B', str(root / 'scripts/recommend_products.py')],
        input=payload, capture_output=True, text=True, encoding='utf-8',
        cwd=tempfile.gettempdir(), timeout=10,
    )
    response = json.loads(process.stdout)
    if set(response) != {'schema_version', 'tool', 'status', 'request', 'data', 'provenance', 'error'}:
        raise AssertionError('Unexpected envelope')
    if process.stderr:
        raise AssertionError('Unexpected stderr: ' + process.stderr)
    return process.returncode, response


class ToolAcceptance(unittest.TestCase):
    def test_real_sample(self):
        code, result = invoke()
        self.assertEqual(code, 0)
        self.assertEqual(result['status'], 'ok')
        self.assertEqual(result['data']['eligible_count'], 9)
        self.assertEqual([p['product_id'] for p in result['data']['recommendations']],
                         ['B09Z2CNHCS', 'B0982NMFNY', 'B091NJTB57'])
        self.assertEqual(result['data']['recommendations'][0]['set_count_from_title'], 2)
        self.assertEqual(len(result['data']['audit']), 30)

    def test_disable_style_preference(self):
        _, result = invoke({**BASE, 'prefer_minimalist': False})
        self.assertEqual(result['data']['recommendations'][0]['product_id'], 'B0982NMFNY')

    def test_single_only_is_not_unknown(self):
        code, result = invoke({**BASE, 'allow_sets': False})
        self.assertEqual(code, 0)
        self.assertEqual(result['status'], 'no_match')

    def test_price_bounds_are_inclusive(self):
        _, result = invoke({**BASE, 'min_price': 32.99, 'max_price': 32.99})
        self.assertEqual(result['data']['selected_count'], 1)
        self.assertEqual(result['data']['recommendations'][0]['product_id'], 'B09Z2CNHCS')

    def test_no_match(self):
        code, result = invoke({**BASE, 'min_price': 1000, 'max_price': 1100})
        self.assertEqual((code, result['status']), (0, 'no_match'))
        self.assertEqual(result['data']['recommendations'], [])

    def test_limit(self):
        _, result = invoke({**BASE, 'limit': 1})
        self.assertEqual(result['data']['selected_count'], 1)

    def test_defaults(self):
        request = {k: v for k, v in BASE.items() if k not in {'limit', 'prefer_minimalist', 'allow_sets'}}
        _, result = invoke(request)
        self.assertEqual(result['request'], BASE)

    def test_invalid_inputs(self):
        changes = [{'limit': True}, {'limit': 4}, {'limit': 1.5}, {'min_price': '15'},
                   {'min_price': True}, {'min_price': -1}, {'min_price': 41},
                   {'allow_sets': 'false'}, {'prefer_minimalist': None}, {'extra': 1}]
        for change in changes:
            with self.subTest(change=change):
                code, result = invoke({**BASE, **change})
                self.assertEqual(code, 2)
                self.assertEqual(result['error']['code'], 'INVALID_INPUT')

    def test_unsupported_request(self):
        for key, value in [('category', 'bag'), ('currency', 'CNY'),
                           ('usage', 'floor'), ('material_family', 'glass')]:
            with self.subTest(key=key):
                code, result = invoke({**BASE, key: value})
                self.assertEqual(code, 2)
                self.assertEqual(result['error']['code'], 'UNSUPPORTED_REQUEST')

    def test_malformed_json(self):
        for payload in ['{', '[]', '{}', '{"x":1,"x":2}', ' ' * 16385,
                        json.dumps({**BASE, 'min_price': float('nan')}),
                        json.dumps({**BASE, 'max_price': float('inf')})]:
            with self.subTest(payload=payload[:40]):
                code, result = invoke(payload=payload)
                self.assertEqual(code, 2)
                self.assertEqual(result['error']['code'], 'INVALID_INPUT')

    def test_missing_and_modified_catalog(self):
        with patch('pathlib.Path.read_bytes', side_effect=FileNotFoundError):
            with self.assertRaises(ToolError) as failure:
                run(BASE)
            self.assertEqual(failure.exception.code, 'DATASET_UNAVAILABLE')
        with patch('pathlib.Path.read_bytes', return_value=b'{}'):
            with self.assertRaises(ToolError) as failure:
                run(BASE)
            self.assertEqual(failure.exception.code, 'DATASET_UNAVAILABLE')

    def test_missing_price_and_conflicts_not_recommended(self):
        _, result = invoke()
        audit = {a['product_id']: a for a in result['data']['audit']}
        self.assertIn('price_missing_or_invalid', audit['B09FPPKWRV']['reasons'])
        self.assertFalse(audit['B0B92NYZH7']['eligible'])
        self.assertFalse(audit['B0B9KQRHPG']['eligible'])
        self.assertFalse(audit['B091YVSN27']['eligible'])

    def test_file_request_from_another_directory(self):
        process = subprocess.run([sys.executable, '-B', str(ROOT / 'scripts/recommend_products.py'),
                                  '--request-file', str(ROOT / 'assets/example-request.json')],
                                 capture_output=True, text=True, encoding='utf-8',
                                 cwd=tempfile.gettempdir(), timeout=10)
        self.assertEqual(process.returncode, 0)
        self.assertEqual(json.loads(process.stdout)['status'], 'ok')

    def test_requests_do_not_modify_catalog(self):
        before = (ROOT / 'assets/products.json').read_bytes()
        invoke()
        self.assertEqual((ROOT / 'assets/products.json').read_bytes(), before)


if __name__ == '__main__':
    unittest.main(verbosity=2)
