from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from .api import issues, reports, settings, stats
from .bootstrap import restore_snapshot_if_empty
from .config import PROJECT_DIR, get_settings
from .db import init_db, is_postgres
from .services.pipeline import Registry

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(name)s  %(message)s")
cfg = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    if cfg.demo_snapshot:
        restore_snapshot_if_empty()
    init_db()
    reg = Registry(cfg.artifacts_dir, cfg.device, cfg.runtime)
    reg.load()
    app.state.registry = reg
    yield


app = FastAPI(title="CivicResolver API", version="1.4.0", lifespan=lifespan,
              description="Multimodal municipal service-request intelligence and prioritisation.")
app.add_middleware(CORSMiddleware, allow_origins=cfg.cors_origins, allow_methods=["*"], allow_headers=["*"])
app.mount("/media", StaticFiles(directory=cfg.media_dir), name="media")
for r in (issues.router, reports.router, stats.router, settings.router):
    app.include_router(r)


@app.get("/api/health", tags=["system"])
def health():
    reg = app.state.registry
    return {
        "status": "ok" if reg.text.ready else "degraded",
        "version": app.version,
        "database": "postgis" if is_postgres else "sqlite",
        "models": {"text": reg.text.ready, "vision": reg.vision.ready, "context": reg.vision.context_ready},
        "device": getattr(reg.text, "device", "n/a"),
        "runtime": reg.text.runtime,
    }


class SPAStaticFiles(StaticFiles):
    """Serve index.html for client-side routes (e.g. /issues/CR-10412)."""

    async def get_response(self, path, scope):
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if exc.status_code == 404 and not path.startswith("api"):
                return await super().get_response("index.html", scope)
            raise


# serve the built dashboard when present (single-process deployment)
_dist = PROJECT_DIR / "web" / "dist"
if _dist.exists():
    app.mount("/", SPAStaticFiles(directory=_dist, html=True), name="web")
