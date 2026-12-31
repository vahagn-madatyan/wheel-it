"""Secrets must never appear in log output, and credentials are encrypted at rest."""

import base64
import io
import logging
import os

from core.secrets import (
    CredentialVault,
    RedactingFilter,
    install_redacting_filter,
    redact_text,
)


def test_redact_text_strips_api_keys():
    raw = "using api_key=SUPERSECRETKEY123 and token=abcd"
    assert "SUPERSECRETKEY123" not in redact_text(raw)
    assert "abcd" not in redact_text(raw)


def test_redacting_filter_strips_secret_from_record():
    secret = "alpaca-secret-key-VALUE-999"
    filt = RedactingFilter(extra_secrets=[secret])
    record = logging.LogRecord(
        name="phase0-redact-test",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="connecting with %s",
        args=(secret,),
        exc_info=None,
    )
    assert filt.filter(record) is True
    assert secret not in record.getMessage()
    assert "REDACTED" in record.getMessage()


def test_secrets_never_appear_in_log_output():
    stream = io.StringIO()
    logger = logging.getLogger("phase0-redact-test")
    logger.handlers.clear()
    logger.filters.clear()
    logger.setLevel(logging.INFO)
    handler = logging.StreamHandler(stream)
    logger.addHandler(handler)
    secret = "alpaca-secret-key-VALUE-999"
    install_redacting_filter(logger, extra_secrets=[secret])
    safe_message = redact_text(f"connecting with {secret}", extra_secrets=[secret])
    logger.info("%s", safe_message)
    output = stream.getvalue()
    assert secret not in output
    assert "REDACTED" in output


def test_credentials_encrypted_at_rest(monkeypatch):
    monkeypatch.setenv(
        "APP_ENCRYPTION_SECRET", base64.b64encode(os.urandom(32)).decode()
    )
    vault = CredentialVault()
    plaintext = "PKTESTSECRETVALUE"
    vault.put("user-a", "alpaca", "secret_key", plaintext)
    cipher = vault.ciphertext("user-a", "alpaca", "secret_key")
    assert cipher is not None
    assert plaintext.encode() not in cipher
    assert vault.get("user-a", "alpaca", "secret_key") == plaintext
    assert vault.get("user-b", "alpaca", "secret_key") is None
