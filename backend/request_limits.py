"""Bound request bodies before FastAPI's JSON parser buffers them."""

from starlette.datastructures import Headers
from starlette.responses import JSONResponse

MAX_API_BODY_BYTES = 128 * 1024


class ApiBodyLimit:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if (scope["type"] != "http" or scope["method"] not in {"POST", "PUT", "PATCH", "DELETE"}
                or not scope["path"].startswith("/api/")):
            await self.app(scope, receive, send)
            return

        async def too_large():
            response = JSONResponse({"detail": "API request bodies must be 128 KiB or less."}, status_code=413)
            await response(scope, receive, send)

        length = Headers(scope=scope).get("content-length", "")
        if length.isascii() and length.isdecimal() and (len(length) > 10 or int(length) > MAX_API_BODY_BYTES):
            await too_large()
            return

        buffer = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            if len(buffer) + len(chunk) > MAX_API_BODY_BYTES:
                await too_large()
                return
            buffer.extend(chunk)
            if not message.get("more_body", False):
                break

        async def replay():
            nonlocal buffer
            if buffer is None:
                return await receive()
            body = bytes(buffer)
            buffer = None
            return {"type": "http.request", "body": body, "more_body": False}

        await self.app(scope, replay, send)
