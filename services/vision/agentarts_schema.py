"""Public HTTPS and the flat, four-operation AgentArts import contract."""
from __future__ import annotations

import ipaddress
import re
from typing import Any
from urllib.parse import urlsplit

from .config import VisionSettings
from .schemas import SceneTemplate, VisionCompareRequest
from .service import AssetResult, GenerationInput

PLACEHOLDER = 'https://vision.example.com'
PREFIX = '/api/v1/vision'


def validate_agentarts_server_url(url: str) -> tuple[bool, str]:
    try:
        parts = urlsplit(url)
        host = (parts.hostname or '').lower().removesuffix('.')
        port = parts.port  # Also validates syntax and range.
        if (parts.scheme != 'https' or not host or parts.username is not None or port == 0
                or parts.query or parts.fragment or '\\' in url or any(c.isspace() or ord(c) < 32 for c in url)):
            return False, 'Expected a public HTTPS base URL without credentials, query or fragment'
        if host == 'localhost' or host.endswith('.localhost') or '%' in host:
            return False, 'A public host is required'
        try:
            addr = ipaddress.ip_address(host)
        except ValueError:
            labels = host.encode('idna').decode('ascii').split('.')
            if (len(labels) < 2 or not re.search('[a-z]', labels[-1])
                    or all(re.fullmatch(r'(?:[0-9]+|0x[0-9a-f]+)', label) for label in labels)
                    or not all(re.fullmatch('[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in labels)):
                return False, 'Invalid public hostname'
        else:
            if (not addr.is_global or addr.is_reserved or addr.is_multicast or addr.is_loopback
                    or (isinstance(addr, ipaddress.IPv6Address) and addr.is_site_local)):
                return False, 'Non-public IP address'
    except (ValueError, UnicodeError):
        return False, 'Malformed server URL'
    return True, 'Public HTTPS URL syntax is valid'


def resolve_agentarts_server_url(settings: VisionSettings) -> tuple[str, bool, bool, str]:
    candidate = (settings.agentarts_server_url.strip() or settings.public_base_url.strip()).rstrip('/')
    valid, reason = validate_agentarts_server_url(candidate)
    if not valid or candidate == PLACEHOLDER:
        return PLACEHOLDER, False, True, f'Configure AGENTARTS_SERVER_URL: {reason}'
    return candidate, True, False, reason


def generation_schema(*, compare: bool = False) -> dict[str, Any]:
    schema = (VisionCompareRequest if compare else GenerationInput).model_json_schema()
    props = schema['properties']
    props['selling_points'] = {'type': 'string', 'description': 'Comma-separated product selling points'}
    if not compare:
        props['wait_timeout_seconds'] = {'type': 'number', 'minimum': 0, 'description': 'Soft wait before polling'}
    return schema


def build_agentarts_openapi_schema(server_url: str = PLACEHOLDER) -> dict[str, Any]:
    valid, reason = validate_agentarts_server_url(server_url)
    if not valid:
        raise ValueError(reason)

    def ref(name: str) -> dict:
        return {'$ref': '#/components/schemas/' + name}

    def content(schema: dict) -> dict:
        return {'application/json': {'schema': schema}}

    def operation(name: str, summary: str, output: dict, **fields: Any) -> dict:
        return {'operationId': name, 'summary': summary, **fields, 'responses': {
            '200': {'description': 'Successful request; check status for generation results',
                    'content': content(output)}, '401': {'description': 'Invalid or missing API key'}}}

    body = {'required': True, 'content': content(ref('GenerationInput'))}
    poll = operation('get_image_generation_task', 'Retrieve a generation task', ref('Asset'), parameters=[{
        'name': 'task_id', 'in': 'path', 'required': True, 'schema': {'type': 'string'}}])
    poll['responses']['404'] = {'description': 'TASK_NOT_FOUND'}
    return {
        'openapi': '3.0.3', 'info': {'title': 'CommerceCanvas Vision', 'version': '1.0'},
        'servers': [{'url': server_url}],
        'paths': {
            PREFIX + '/generate': {'post': operation('generate_commerce_image', 'Generate a product image',
                                                     ref('Asset'), requestBody=body)},
            PREFIX + '/tasks': {'post': operation('submit_image_generation_task', 'Start background generation',
                                                  ref('Asset'), requestBody=body)},
            PREFIX + '/tasks/{task_id}': {'get': poll},
            PREFIX + '/templates': {'get': operation('list_scene_templates', 'List supported scene templates', {
                'type': 'object', 'properties': {'templates': {'type': 'array', 'items': ref('SceneTemplate')}}})},
        },
        'security': [{'ApiKey': []}, {'Bearer': []}, {'QueryKey': []}],
        'components': {
            'schemas': {'GenerationInput': generation_schema(), 'Asset': AssetResult.model_json_schema(mode='serialization'),
                        'SceneTemplate': SceneTemplate.model_json_schema()},
            'securitySchemes': {'ApiKey': {'type': 'apiKey', 'in': 'header', 'name': 'X-API-Key'},
                                'Bearer': {'type': 'http', 'scheme': 'bearer'},
                                'QueryKey': {'type': 'apiKey', 'in': 'query', 'name': 'api_key'}},
        },
    }
