"""Ensure a profile row exists for the authenticated user."""

from __future__ import annotations

import uuid


async def ensure_profile(db, user_id: str) -> None:
    await db.execute(
        """
        INSERT INTO public.profiles (id, email)
        VALUES ($1, $2)
        ON CONFLICT (id) DO NOTHING
        """,
        uuid.UUID(user_id),
        None,
    )
