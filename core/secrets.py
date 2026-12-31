"""Per-user broker credentials: encrypted at rest and redacted from logs."""

from __future__ import annotations

import base64
import logging
import os
import re
from dataclasses import dataclass
from typing import Iterable, Optional

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from core.tenant import TenantStore

_REDACTED = "***REDACTED***"
_SECRET_PATTERNS = [
    re.compile(r"(?i)(api[_-]?key|secret[_-]?key|token|password)\s*[:=]\s*\S+"),
    re.compile(r"AK[A-Z0-9]{16,}"),
    re.compile(r"SK[A-Za-z0-9]{16,}"),
]


def redact_text(text: str, extra_secrets: Optional[Iterable[str]] = None) -> str:
    """Return a copy of *text* with credential-like values replaced."""
    redacted = text
    if extra_secrets:
        for secret in extra_secrets:
            if secret:
                redacted = redacted.replace(secret, _REDACTED)
    for pattern in _SECRET_PATTERNS:
        redacted = pattern.sub(_REDACTED, redacted)
    return redacted


class RedactingFilter(logging.Filter):
    """Logging filter that strips secrets from log records."""

    def __init__(self, extra_secrets: Optional[Iterable[str]] = None) -> None:
        super().__init__()
        self._secrets = [s for s in (extra_secrets or []) if s]

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            rendered = record.getMessage()
        except Exception:
            rendered = str(record.msg)
        record.msg = redact_text(rendered, self._secrets)
        record.args = None
        return True


def install_redacting_filter(
    logger: Optional[logging.Logger] = None,
    extra_secrets: Optional[Iterable[str]] = None,
) -> RedactingFilter:
    target = logger or logging.getLogger()
    filt = RedactingFilter(extra_secrets)
    target.addFilter(filt)
    for handler in target.handlers:
        handler.addFilter(filt)
    return filt


def _kek_from_env() -> bytes:
    secret = os.environ.get("APP_ENCRYPTION_SECRET")
    if not secret:
        raise ValueError("APP_ENCRYPTION_SECRET environment variable is not set")
    kek = base64.b64decode(secret)
    if len(kek) != 32:
        raise ValueError("APP_ENCRYPTION_SECRET must decode to exactly 32 bytes")
    return kek


@dataclass(frozen=True)
class EncryptedCredential:
    user_id: str
    provider: str
    key_name: str
    encrypted_value: bytes
    encrypted_dek: bytes
    nonce: bytes
    dek_nonce: bytes


def encrypt_secret(plaintext: str) -> tuple[bytes, bytes, bytes, bytes]:
    kek = _kek_from_env()
    dek = AESGCM.generate_key(bit_length=256)
    nonce = os.urandom(12)
    dek_nonce = os.urandom(12)
    encrypted_value = AESGCM(dek).encrypt(nonce, plaintext.encode("utf-8"), None)
    encrypted_dek = AESGCM(kek).encrypt(dek_nonce, dek, None)
    return encrypted_value, encrypted_dek, nonce, dek_nonce


def decrypt_secret(
    encrypted_value: bytes,
    encrypted_dek: bytes,
    nonce: bytes,
    dek_nonce: bytes,
) -> str:
    kek = _kek_from_env()
    dek = AESGCM(kek).decrypt(dek_nonce, encrypted_dek, None)
    return AESGCM(dek).decrypt(nonce, encrypted_value, None).decode("utf-8")


class CredentialVault:
    """In-memory per-user credential store with envelope encryption."""

    def __init__(self) -> None:
        self._store: TenantStore[EncryptedCredential] = TenantStore()

    def put(self, user_id: str, provider: str, key_name: str, plaintext: str) -> None:
        encrypted_value, encrypted_dek, nonce, dek_nonce = encrypt_secret(plaintext)
        resource_id = f"{provider}:{key_name}"
        self._store.put(
            user_id,
            resource_id,
            EncryptedCredential(
                user_id=user_id,
                provider=provider,
                key_name=key_name,
                encrypted_value=encrypted_value,
                encrypted_dek=encrypted_dek,
                nonce=nonce,
                dek_nonce=dek_nonce,
            ),
        )

    def get(self, user_id: str, provider: str, key_name: str) -> Optional[str]:
        row = self._store.get(user_id, f"{provider}:{key_name}")
        if row is None:
            return None
        return decrypt_secret(
            row.encrypted_value, row.encrypted_dek, row.nonce, row.dek_nonce
        )

    def ciphertext(self, user_id: str, provider: str, key_name: str) -> Optional[bytes]:
        row = self._store.get(user_id, f"{provider}:{key_name}")
        if row is None:
            return None
        return row.encrypted_value
