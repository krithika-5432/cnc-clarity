"""Security headers, request size limits and CSRF (double-submit cookie) protection."""

from __future__ import annotations

import hmac
from urllib.parse import urlsplit

from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from cnc_clarity.config import get_settings

CSRF_COOKIE = "cc_csrf"
CSRF_HEADER = "x-csrf-token"
UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}
# Endpoints reachable without an existing session. They are still protected by Origin checks.
CSRF_EXEMPT = {
    "/api/v1/auth/login", "/api/v1/auth/register", "/api/v1/auth/forgot-password",
    "/api/v1/auth/reset-password", "/api/v1/auth/refresh",
}


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        response = await call_next(request)
        h = response.headers
        h.setdefault("X-Content-Type-Options", "nosniff")
        h.setdefault("X-Frame-Options", "DENY")
        h.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        h.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        h.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        is_pdf = request.url.path.startswith("/api/v1/manuals/") and request.url.path.endswith("/file")
        if is_pdf:
            # Browsers' built-in PDF viewers need object/plugin rendering; still forbid framing.
            h.setdefault("Content-Security-Policy", "frame-ancestors 'none'")
        elif not request.url.path.startswith(("/api/docs", "/api/openapi")):
            h.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        if get_settings().is_production:
            h.setdefault("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
        if request.url.path.startswith("/api/v1/") and "cache-control" not in h:
            h["Cache-Control"] = "no-store"
        return response


class BodySizeLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        settings = get_settings()
        limit = (settings.max_upload_mb if request.url.path.endswith("/manuals/upload") else
                 settings.max_csv_mb if "/history/import" in request.url.path else 1) * 1024 * 1024
        length = request.headers.get("content-length")
        if length and length.isdigit() and int(length) > limit:
            return JSONResponse({"error": {"code": "payload_too_large", "message": "Request body is too large."}},
                                status_code=413)
        return await call_next(request)


class CSRFMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        if request.method in UNSAFE and request.url.path.startswith("/api/v1/"):
            settings = get_settings()
            origin = request.headers.get("origin")
            allowed = {settings.web_origin.rstrip("/"), settings.api_base_url.rstrip("/")}
            if origin and origin.rstrip("/") not in allowed and not _same_host(origin, request):
                return _deny("Cross-origin request rejected.")
            if request.url.path not in CSRF_EXEMPT:
                cookie = request.cookies.get(CSRF_COOKIE, "")
                header = request.headers.get(CSRF_HEADER, "")
                if not cookie or not header or not hmac.compare_digest(cookie, header):
                    return _deny("CSRF token missing or invalid.")
        return await call_next(request)


def _same_host(origin: str, request: Request) -> bool:
    # Single-origin deployments (Caddy, or a Cloudflare quick tunnel whose hostname changes on every
    # restart) serve the browser and the API from one host. A cross-site page cannot make the browser send
    # an Origin whose host equals the Host header of the request, so this keeps the Origin check strict
    # without pinning WEB_ORIGIN to one hostname. The double-submit token below is still required.
    host = request.headers.get("host", "").strip().lower()
    netloc = urlsplit(origin.strip()).netloc.lower()
    return bool(host) and netloc == host


def _deny(message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": "csrf_failed", "message": message}}, status_code=403)
