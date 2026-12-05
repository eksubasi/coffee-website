"""Model fields that encrypt their value at rest (KAN-85).

``EncryptedTextField`` stores a Fernet token (AES-128-CBC + HMAC-SHA256) in a
``text`` column and gives Python code the plain value. Keys come from the
``FIELD_ENCRYPTION_KEY`` setting: one or more comma-separated Fernet keys; the
first one encrypts, all of them decrypt (key rotation).

Encrypted values cannot be filtered or ordered in SQL: every encryption of the
same text is different. Empty strings and ``None`` are stored as they are.
"""

from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.db import models


@lru_cache(maxsize=4)
def _fernet_for(keys):
    if not keys:
        raise ImproperlyConfigured("FIELD_ENCRYPTION_KEY is not set.")
    try:
        return MultiFernet([Fernet(key.strip()) for key in keys.split(",") if key.strip()])
    except ValueError as exc:
        raise ImproperlyConfigured(
            "FIELD_ENCRYPTION_KEY must be one or more comma-separated Fernet keys."
        ) from exc


def fernet():
    return _fernet_for(getattr(settings, "FIELD_ENCRYPTION_KEY", ""))


def encrypt(value):
    if value is None or value == "":
        return value
    return fernet().encrypt(str(value).encode()).decode()


def decrypt(value):
    if value is None or value == "":
        return value
    return fernet().decrypt(value.encode()).decode()


def is_encrypted(value):
    if not value:
        return False
    try:
        decrypt(value)
    except InvalidToken:
        return False
    return True


class EncryptedTextField(models.TextField):
    """A text field encrypted at rest. ``max_length`` is validated, not stored."""

    def from_db_value(self, value, expression, connection):
        return decrypt(value)

    def get_prep_value(self, value):
        return encrypt(super().get_prep_value(value))
