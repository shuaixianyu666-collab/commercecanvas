"""ASGI gateway for the Vision workbench, REST and remote MCP transports."""
from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from secrets import compare_digest
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.routing import get_route_path
from starlette.types import ASGIApp, Receive, Scope, Send

from .agentarts_schema import PREFIX, build_agentarts_openapi_schema, resolve_agentarts_server_url
from .config import VisionSettings
from .mcp_server import MCPServer
from .prompt_engine import get_scene_templates
from .schemas import VisionCompareRequest
from .service import GenerationInput, ServiceSettings, VisionGenerationService


class KeyGateway:
    def __init__(self, app: ASGIApp, settings: VisionSettings, mcp: MCPServer):
        self.app, self.mcp = app, mcp
        self.key = settings.vision_api_key.encode('utf-8')
        self.origins = set(settings.get_cors_origins()) - {'*'}
        for base in (settings.public_base_url, settings.agentarts_server_url):
            if base:
                try:
                    url = urlsplit(base)
                except ValueError:
                    continue
                self.origins.add(f'{url.scheme}://{url.netloc}')

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope['type'] == 'http':
            request = Request(scope)
            path = get_route_path(scope)
            protected = path.startswith((PREFIX + '/', '/mcp'))
            if self.key and protected and request.method != 'OPTIONS':
                scheme, _, token = request.headers.get('authorization', '').partition(' ')
                keys = [request.headers.get('x-api-key', ''), request.query_params.get('api_key', '')]
                if scheme.lower() == 'bearer':
                    keys.append(token)
                if not any(compare_digest(k.encode('utf-8'), self.key) for k in keys) and not self.mcp.session_authorized(request):
                    response = JSONResponse({'error_code': 'UNAUTHORIZED',
                                             'error_msg': 'Invalid or missing API key'}, status_code=401)
                    await response(scope, receive, send)
                    return
            origin = request.headers.get('origin')
            if path.startswith('/mcp') and origin is not None and origin not in self.origins:
                await Response(status_code=403)(scope, receive, send)
                return
        await self.app(scope, receive, send)


class PublicImages(StaticFiles):
    """Never expose task records or generated JSON sidecars through public URLs."""
    async def check_config(self) -> None:
        if Path(self.directory).exists():
            await super().check_config()

    async def get_response(self, path: str, scope: Scope) -> Response:
        item = Path(path)
        if item.parts[:1] != ('generated',) or item.suffix.lower() not in {'.png', '.jpg', '.webp'}:
            return Response(status_code=404)
        return await super().get_response(path, scope)


def create_app(settings: VisionSettings | None = None, service: VisionGenerationService | None = None) -> FastAPI:
    settings = settings or (service.settings if service is not None else ServiceSettings.load())
    service = service or VisionGenerationService(settings)
    mcp = MCPServer(service)
    server_url, valid, placeholder, reason = resolve_agentarts_server_url(settings)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        try:
            yield
        finally:
            await service.drain()

    app = FastAPI(title='CommerceCanvas Vision', lifespan=lifespan)
    app.add_middleware(KeyGateway, settings=settings, mcp=mcp)
    app.add_middleware(CORSMiddleware, allow_origins=settings.get_cors_origins(),
                       allow_methods=['*'], allow_headers=['*'], expose_headers=[
                           'Mcp-Session-Id', 'X-AgentArts-Server-Valid', 'X-AgentArts-Server-Placeholder'])
    app.include_router(mcp.router)

    @app.get('/', include_in_schema=False)
    async def index():
        return RedirectResponse('/workbench/', status_code=307)

    @app.get('/health')
    async def health():
        default = settings.default_provider
        return {'status': 'ok', 'auth_required': bool(settings.vision_api_key), 'default_provider': default,
                'default_model': service.registry.get(default).default_model if service.registry.has(default) else '',
                'public_base_url': settings.public_base_url, 'agentarts_server_url': '' if placeholder else server_url,
                'agentarts_server_url_valid': valid, 'agentarts_server_url_placeholder': placeholder,
                'agentarts_server_url_reason': reason, 'ref_image_base_url': settings.ref_image_base_url}

    @app.get(PREFIX + '/providers')
    async def providers():
        return {'default_provider': settings.default_provider, 'providers': service.registry.list_providers()}

    @app.get(PREFIX + '/templates')
    async def templates():
        return {'templates': get_scene_templates()}

    @app.post(PREFIX + '/generate')
    async def generate(req: GenerationInput):
        return await service.generate(req)

    @app.post(PREFIX + '/tasks')
    async def submit(req: GenerationInput):
        return await service.submit_task(req)

    @app.get(PREFIX + '/tasks/{task_id}')
    async def get_task(task_id: str):
        result = await service.get_task(task_id)
        if result is None:
            return JSONResponse({'error_code': 'TASK_NOT_FOUND', 'error_msg': 'Task not found'}, status_code=404)
        return result

    @app.post(PREFIX + '/compare')
    async def compare(req: VisionCompareRequest):
        return await service.compare(req)

    @app.get(PREFIX + '/assets')
    async def assets(limit: int = 20, product_id: str | None = None):
        return service.list_assets(limit, product_id)

    @app.get(PREFIX + '/agentarts-schema')
    async def schema():
        return JSONResponse(build_agentarts_openapi_schema(server_url), headers={
            'X-AgentArts-Server-Valid': str(valid).lower(),
            'X-AgentArts-Server-Placeholder': str(placeholder).lower()})

    app.mount('/assets', PublicImages(directory=settings.storage_dir, check_dir=False), name='assets')
    app.mount('/workbench', StaticFiles(directory=Path(__file__).with_name('workbench'),
                                        html=True, check_dir=False), name='workbench')
    return app


app = create_app()
