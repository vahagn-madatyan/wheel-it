"""Minimal GoTrue/Supabase Auth stand-in for local verification.

Issues HS256 JWTs that the FastAPI auth dependency already accepts.
Never talks to a hosted Supabase project.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import asyncpg
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from jose import JWTError, jwt
from pydantic import BaseModel

JWT_SECRET = os.environ.get("SUPABASE_JWT_SECRET", "local-supabase-jwt-secret")
ANON_KEY = os.environ.get("NEXT_PUBLIC_SUPABASE_ANON_KEY", "local-anon-key")
DATABASE_URL = os.environ["DATABASE_URL"]

app = FastAPI(title="wheel-it local auth")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_pool: Optional[asyncpg.Pool] = None
_refresh: dict[str, str] = {}


class PasswordBody(BaseModel):
    email: str
    password: str


def _hash_password(password: str) -> str:
    return hashlib.sha256(f"wheelit:{password}".encode()).hexdigest()


def _user_payload(user_id: str, email: str) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    return {
        "id": user_id,
        "aud": "authenticated",
        "role": "authenticated",
        "email": email,
        "email_confirmed_at": now.isoformat(),
        "created_at": now.isoformat(),
        "updated_at": now.isoformat(),
        "app_metadata": {"provider": "email", "providers": ["email"]},
        "user_metadata": {"email": email},
    }


def _issue_session(user_id: str, email: str) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    exp = now + timedelta(hours=8)
    access = jwt.encode(
        {
            "aud": "authenticated",
            "role": "authenticated",
            "sub": user_id,
            "email": email,
            "iat": int(now.timestamp()),
            "exp": int(exp.timestamp()),
        },
        JWT_SECRET,
        algorithm="HS256",
    )
    refresh = uuid.uuid4().hex
    _refresh[refresh] = user_id
    return {
        "access_token": access,
        "token_type": "bearer",
        "expires_in": 8 * 3600,
        "expires_at": int(exp.timestamp()),
        "refresh_token": refresh,
        "user": _user_payload(user_id, email),
    }


async def _db() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(DATABASE_URL, min_size=1, max_size=5)
    return _pool


def _check_anon(apikey: Optional[str], authorization: Optional[str]) -> None:
    token = apikey or ""
    if authorization and authorization.lower().startswith("bearer "):
        bearer = authorization.split(" ", 1)[1]
        if bearer == ANON_KEY or bearer:
            return
    if token == ANON_KEY or token:
        return
    raise HTTPException(status_code=401, detail="missing api key")


@app.on_event("startup")
async def _startup() -> None:
    await _db()


@app.get("/auth/v1/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/auth/v1/signup")
async def signup(
    body: PasswordBody,
    apikey: Optional[str] = Header(default=None),
    authorization: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    _check_anon(apikey, authorization)
    pool = await _db()
    user_id = str(uuid.uuid4())
    try:
        async with pool.acquire() as conn:
            await conn.execute(
                "INSERT INTO auth.users (id, email, encrypted_password) VALUES ($1, $2, $3)",
                uuid.UUID(user_id),
                body.email.lower(),
                _hash_password(body.password),
            )
            await conn.execute(
                "INSERT INTO public.profiles (id, email) VALUES ($1, $2)",
                uuid.UUID(user_id),
                body.email.lower(),
            )
    except asyncpg.UniqueViolationError:
        raise HTTPException(status_code=400, detail="User already registered")
    return _issue_session(user_id, body.email.lower())


@app.post("/auth/v1/token")
async def token(
    request: Request,
    apikey: Optional[str] = Header(default=None),
    authorization: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    _check_anon(apikey, authorization)
    grant = request.query_params.get("grant_type", "password")
    payload = await request.json()
    pool = await _db()
    if grant == "refresh_token":
        refresh = payload.get("refresh_token")
        user_id = _refresh.get(refresh or "")
        if not user_id:
            raise HTTPException(status_code=401, detail="invalid refresh token")
        async with pool.acquire() as conn:
            row = await conn.fetchrow(
                "SELECT id, email FROM auth.users WHERE id = $1", uuid.UUID(user_id)
            )
        if row is None:
            raise HTTPException(status_code=401, detail="invalid refresh token")
        return _issue_session(str(row["id"]), row["email"])

    email = str(payload.get("email", "")).lower()
    password = str(payload.get("password", ""))
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT id, email, encrypted_password FROM auth.users WHERE email = $1",
            email,
        )
    if row is None or not hmac.compare_digest(
        row["encrypted_password"], _hash_password(password)
    ):
        raise HTTPException(status_code=400, detail="Invalid login credentials")
    return _issue_session(str(row["id"]), row["email"])


@app.get("/auth/v1/user")
async def get_user(
    authorization: Optional[str] = Header(default=None),
    apikey: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    _check_anon(apikey, authorization)
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="missing token")
    token = authorization.split(" ", 1)[1]
    try:
        payload = jwt.decode(
            token, JWT_SECRET, algorithms=["HS256"], audience="authenticated"
        )
    except JWTError:
        raise HTTPException(status_code=401, detail="invalid token")
    return _user_payload(payload["sub"], payload.get("email", ""))


@app.post("/auth/v1/logout")
async def logout() -> JSONResponse:
    return JSONResponse({"status": "ok"})


@app.get("/auth/v1/settings")
async def settings() -> dict[str, Any]:
    return {
        "external": {"email": True},
        "disable_signup": False,
        "mailer_autoconfirm": True,
    }
