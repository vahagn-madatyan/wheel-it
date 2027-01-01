"""FastAPI application entry point.

Start with:
    cd /path/to/wheeely && PYTHONPATH=. uvicorn apps.api.main:app --reload
"""

import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from apps.api.services.proposals import ProposalStore
from apps.api.services.task_store import TaskStore, periodic_cleanup
from apps.api.services.rate_limiter import RateLimiter
from apps.api.routers import keys, screen, positions, trading
from core.secrets import install_redacting_filter

logger = logging.getLogger(__name__)
install_redacting_filter(logging.getLogger())


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage app lifecycle: start TTL cleanup task, init Redis, cancel on shutdown."""
    store = TaskStore()
    app.state.task_store = store
    app.state.proposal_store = ProposalStore()

    # Redis for rate limiting (optional — degrades to no-op when unset)
    redis_url = os.environ.get("REDIS_URL")
    redis_client = None
    if redis_url:
        import redis.asyncio as aioredis

        redis_client = aioredis.from_url(redis_url, decode_responses=True)
        logger.info("Redis connected for rate limiting")
    else:
        logger.info("REDIS_URL not set — rate limiting disabled")

    app.state.redis_client = redis_client
    app.state.rate_limiter = RateLimiter(redis_client)

    cleanup_task = asyncio.create_task(periodic_cleanup(store, interval=300))

    yield

    cleanup_task.cancel()
    try:
        await cleanup_task
    except asyncio.CancelledError:
        pass

    if redis_client is not None:
        await redis_client.aclose()
        logger.info("Redis connection closed")


app = FastAPI(
    title="Wheeely Screening API",
    description="HTTP wrapper around the options wheel screener engine",
    version="0.1.0",
    lifespan=lifespan,
)

# CORS — origins from env var; defaults to ["*"] for local dev
_cors_raw = os.environ.get("CORS_ORIGINS", "*")
_cors_origins = (
    ["*"] if _cors_raw.strip() == "*" else [o.strip() for o in _cors_raw.split(",")]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(screen.router)
app.include_router(positions.router)
app.include_router(keys.router)
app.include_router(trading.router)


@app.get("/api/health")
async def health_check():
    """Render liveness/readiness probe — returns 200 with status ok."""
    return JSONResponse({"status": "ok"})
