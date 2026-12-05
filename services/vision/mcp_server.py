"""MCP tools over Streamable HTTP and the legacy endpoint/message SSE transport."""
from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass, field
from secrets import token_urlsafe
from time import monotonic
from typing import Any

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import ValidationError
from starlette.routing import get_route_path

from .agentarts_schema import generation_schema
from .prompt_engine import get_scene_templates
from .schemas import VisionCompareRequest
from .service import GenerationInput, VisionGenerationService

MAX_MCP_SESSIONS = 256
SESSION_IDLE_TTL_SECONDS = 1800.0
MAX_SSE_QUEUE_SIZE = 64

VERSIONS = ('2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05')
GENERATE = 'generate_commerce_image'
SUBMIT = 'submit_image_generation_task'
POLL = 'get_image_generation_task'
COMPARE = 'compare_commerce_image'
DISCOVER = 'list_vision_templates_and_providers'


def _tools() -> list[dict]:
    definitions = [
        (GENERATE, 'Generate a product image; poll the task if still running.', generation_schema()),
        (SUBMIT, 'Submit a background generation task.', generation_schema()),
        (POLL, 'Read a submitted task by ID.', {'type': 'object', 'properties': {
            'task_id': {'type': 'string'}}, 'required': ['task_id']}),
        (COMPARE, 'Compare raw and structured prompts with one shared reference.', generation_schema(compare=True)),
        (DISCOVER, 'List scene templates and provider capabilities.', {'type': 'object', 'properties': {}}),
    ]
    return [dict(name=name, description=desc, inputSchema=schema) for name, desc, schema in definitions]


def _tool_result(data: dict, failed: bool = False) -> dict:
    return {'content': [{'type': 'text', 'text': json.dumps(data, ensure_ascii=False)}],
            'structuredContent': data, 'isError': failed}


class RpcError(Exception):
    def __init__(self, code: int, message: str):
        super().__init__(message)
        self.code = code


def _error(req_id: Any, code: int, message: str) -> dict:
    return {'jsonrpc': '2.0', 'id': req_id, 'error': {'code': code, 'message': message}}


@dataclass
class Session:
    legacy: bool
    last_active: float = field(default_factory=lambda: monotonic())
    queue: asyncio.Queue[dict | None] = field(default_factory=lambda: asyncio.Queue(maxsize=MAX_SSE_QUEUE_SIZE))
    listening: bool = False
    in_flight: int = 0

    def drain_queue(self) -> None:
        while not self.queue.empty():
            self.queue.get_nowait()
            self.queue.task_done()


class MCPServer:
    def __init__(self, service: VisionGenerationService):
        self.service = service
        self.sessions: dict[str, Session] = {}
        self.router = APIRouter()
        for path, method, handler in [('/mcp', 'POST', self.post), ('/mcp', 'GET', self.listen),
                                      ('/mcp', 'DELETE', self.close), ('/mcp/sse', 'GET', self.sse),
                                      ('/mcp/messages', 'POST', self.message)]:
            self.router.add_api_route(path, handler, methods=[method], include_in_schema=False)

    def _remove(self, sid: str) -> None:
        session = self.sessions.pop(sid)
        session.drain_queue()
        if session.listening:
            session.queue.put_nowait(None)  # Wake a blocked stream after making room.

    def _expire_idle(self) -> None:
        cutoff = monotonic() - SESSION_IDLE_TTL_SECONDS
        for sid, session in list(self.sessions.items()):
            if session.last_active < cutoff:
                self._remove(sid)

    def _new(self, *, legacy: bool) -> str:
        self._expire_idle()
        if len(self.sessions) >= MAX_MCP_SESSIONS:
            raise HTTPException(status_code=503, detail='MCP session limit reached')
        sid = token_urlsafe(32)
        self.sessions[sid] = Session(legacy)
        return sid

    @staticmethod
    def _sid(request: Request) -> str:
        return request.headers.get('mcp-session-id') or request.query_params.get('session_id', '')

    def session_authorized(self, request: Request) -> bool:
        self._expire_idle()
        # Only the very same legacy session can deliver messages or revoke itself.
        if request.method == 'POST' and get_route_path(request.scope) == '/mcp/messages':
            sid = request.query_params.get('session_id', '')
        elif request.method == 'DELETE' and get_route_path(request.scope) == '/mcp':
            sid = self._sid(request)
        else:
            return False
        session = self.sessions.get(sid)
        return session is not None and session.legacy

    async def _call(self, params: dict) -> dict:
        name, args = params.get('name'), params.get('arguments', {})
        if not isinstance(args, dict):
            raise RpcError(-32602, 'arguments must be an object')
        if name == DISCOVER:
            return _tool_result({'templates': [t.model_dump() for t in get_scene_templates()],
                                 'providers': [p.model_dump() for p in self.service.registry.list_providers()]})
        if name == COMPARE:
            pair = await self.service.compare(VisionCompareRequest.model_validate(args))
            return _tool_result(pair.model_dump(), 'failed' in (pair.structured.status, pair.raw_baseline.status))
        if name == POLL:
            if not isinstance(args.get('task_id'), str) or not args['task_id']:
                raise RpcError(-32602, 'task_id is required')
            asset = await self.service.get_task(args['task_id'])
            if asset is None:
                return _tool_result({'error_code': 'TASK_NOT_FOUND', 'error_msg': 'Task not found'}, True)
        elif name in (GENERATE, SUBMIT):
            req = GenerationInput.model_validate(args)
            asset = await (self.service.generate(req) if name == GENERATE else self.service.submit_task(req))
        else:
            raise RpcError(-32602, 'Unknown tool')
        return _tool_result(asset.model_dump(), asset.status == 'failed')

    async def _dispatch(self, msg: Any) -> dict | None:
        if not isinstance(msg, dict) or msg.get('jsonrpc') != '2.0' or not isinstance(msg.get('method'), str):
            return _error(None, -32600, 'Invalid Request')
        if 'id' not in msg:  # Includes notifications/initialized: no JSON-RPC reply.
            return None
        req_id, method, params = msg['id'], msg['method'], msg.get('params', {})
        if type(req_id) not in (int, str):
            return _error(None, -32600, 'Invalid request id')
        try:
            if not isinstance(params, dict):
                raise RpcError(-32602, 'params must be an object')
            if method == 'initialize':
                requested = params.get('protocolVersion')
                result = {'protocolVersion': requested if requested in VERSIONS else VERSIONS[0],
                          'capabilities': {'tools': {'listChanged': False}},
                          'serverInfo': {'name': 'commercecanvas-vision', 'version': '1.0'}}
            elif method == 'ping':
                result = {}
            elif method == 'tools/list':
                result = {'tools': _tools()}
            elif method == 'tools/call':
                result = await self._call(params)
            else:
                raise RpcError(-32601, 'Method not found')
        except ValidationError as exc:
            return _error(req_id, -32602, str(exc))
        except RpcError as exc:
            return _error(req_id, exc.code, str(exc))
        return {'jsonrpc': '2.0', 'id': req_id, 'result': result}

    async def _read(self, request: Request) -> tuple[Any, dict | None]:
        try:
            msg = await request.json()
        except (ValueError, UnicodeError):
            return None, _error(None, -32700, 'Parse error')
        return msg, None

    async def post(self, request: Request) -> Response:
        self._expire_idle()
        sid = self._sid(request)
        session = self.sessions.get(sid)
        if sid and (session is None or session.legacy):
            return Response(status_code=404)
        if session is not None:
            session.last_active = monotonic()
        msg, error = await self._read(request)
        if error:
            return JSONResponse(error, status_code=400)
        if isinstance(msg, dict) and msg.get('method') not in ('initialize', 'ping') and not sid:
            return JSONResponse(_error(msg.get('id'), -32600, 'Missing MCP session'), status_code=400)
        version = request.headers.get('mcp-protocol-version')
        if version and version not in VERSIONS:
            return JSONResponse(_error(None, -32600, 'Unsupported protocol version'), status_code=400)
        reply = await self._dispatch(msg)
        if session is not None:
            if self.sessions.get(sid) is not session:
                return Response(status_code=404)
            session.last_active = monotonic()
        if reply is None:
            return Response(status_code=202)
        headers = {}
        if isinstance(msg, dict) and msg.get('method') == 'initialize' and 'result' in reply:
            headers['Mcp-Session-Id'] = sid or self._new(legacy=False)
        return JSONResponse(reply, headers=headers)

    def _stream(self, sid: str) -> StreamingResponse:
        session = self.sessions[sid]
        session.last_active = monotonic()
        session.listening = True

        async def frames():
            try:
                if session.legacy:
                    yield f'event: endpoint\ndata: /mcp/messages?session_id={sid}\n\n'
                while True:
                    reply = await session.queue.get()
                    session.queue.task_done()
                    if reply is None:
                        break
                    session.last_active = monotonic()
                    yield 'event: message\ndata: ' + json.dumps(reply, ensure_ascii=False) + '\n\n'
            finally:
                session.listening = False
                session.drain_queue()
                session.last_active = monotonic()
                if session.legacy and self.sessions.get(sid) is session:
                    self._remove(sid)

        return StreamingResponse(frames(), media_type='text/event-stream', headers={
            'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})

    async def sse(self) -> Response:
        return self._stream(self._new(legacy=True))

    async def listen(self, request: Request) -> Response:
        self._expire_idle()
        sid = self._sid(request)
        session = self.sessions.get(sid)
        if not session or session.legacy:
            return Response(status_code=404 if sid else 400)
        if session.listening:
            return Response(status_code=409)
        return self._stream(sid)

    async def message(self, request: Request) -> Response:
        self._expire_idle()
        sid = request.query_params.get('session_id', '')
        session = self.sessions.get(sid)
        if not session or not session.legacy:
            return Response(status_code=404)
        session.last_active = monotonic()
        msg, error = await self._read(request)
        expects_reply = error is not None or not (
            isinstance(msg, dict) and msg.get('jsonrpc') == '2.0' and isinstance(msg.get('method'), str) and 'id' not in msg
        )
        if expects_reply:
            if session.queue.qsize() + session.in_flight >= MAX_SSE_QUEUE_SIZE:
                req_id = msg.get('id') if isinstance(msg, dict) else None
                return JSONResponse(_error(req_id, -32000, 'SSE response queue is full'), status_code=503)
            session.in_flight += 1
        try:
            reply = error or await self._dispatch(msg)
            if self.sessions.get(sid) is not session:
                return Response(status_code=404)
            session.last_active = monotonic()
            if reply is not None:
                session.queue.put_nowait(reply)
        finally:
            if expects_reply:
                session.in_flight = max(0, session.in_flight - 1)
        return Response(status_code=202)

    async def close(self, request: Request) -> Response:
        self._expire_idle()
        sid = self._sid(request)
        if sid not in self.sessions:
            return Response(status_code=404)
        self._remove(sid)
        return Response(status_code=204)
