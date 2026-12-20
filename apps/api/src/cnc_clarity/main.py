"""FastAPI application factory."""

from __future__ import annotations

import logging

from fastapi import FastAPI

from cnc_clarity.api.v1 import admin_routes, auth, core_routes, work_routes
from cnc_clarity.config import get_settings
from cnc_clarity.core.errors import install_error_handlers
from cnc_clarity.core.middleware import BodySizeLimitMiddleware, CSRFMiddleware, SecurityHeadersMiddleware


def create_app() -> FastAPI:
    settings = get_settings()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    docs = settings.expose_docs and not settings.is_production
    app = FastAPI(
        title="CNC Clarity API",
        version=settings.app_version,
        description="Manual-grounded CNC fault intelligence. Manual knowledge, fault history and forecasts are "
                    "always reported as separate evidence sources.",
        docs_url="/api/docs" if docs else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if docs else None,
        debug=False,
    )
    # Middleware order: outermost first in execution is the last added.
    app.add_middleware(CSRFMiddleware)
    app.add_middleware(BodySizeLimitMiddleware)
    app.add_middleware(SecurityHeadersMiddleware)
    # No CORS middleware: web and API share one origin through the reverse proxy (A4).
    install_error_handlers(app)
    prefix = "/api/v1"
    app.include_router(auth.router, prefix=prefix)
    app.include_router(core_routes.router, prefix=prefix)
    app.include_router(work_routes.router, prefix=prefix)
    app.include_router(admin_routes.router, prefix=prefix)
    return app


app = create_app()
