"""Production settings. All hosts and origins must come from the environment.

Startup fails fast (ImproperlyConfigured) when a required value is missing or
unsafe, so a misconfigured deploy never serves traffic. See docs/security.md.
"""

from django.core.exceptions import ImproperlyConfigured

from .base import *  # noqa: F403
from .base import BASE_DIR, FIELD_ENCRYPTION_KEY, REST_FRAMEWORK, SECRET_KEY, env
from .base import MIDDLEWARE as BASE_MIDDLEWARE

MIN_SECRET_KEY_LENGTH = 32


def required_list(name):
    """A comma-separated env var that must contain at least one value."""
    values = [value.strip() for value in env.list(name, default=[]) if value.strip()]
    if not values:
        raise ImproperlyConfigured(f"{name} must be set (comma-separated) in production.")
    return values


if len(SECRET_KEY) < MIN_SECRET_KEY_LENGTH:
    raise ImproperlyConfigured(
        f"SECRET_KEY must be at least {MIN_SECRET_KEY_LENGTH} characters in production."
    )

# KAN-85: sensitive user fields are encrypted at rest. The key is required and
# must not be the public development key from dev.py.
DEV_FIELD_ENCRYPTION_KEY = "NyBrcEFVrs0Uo-hwLgAEVAFZn2pLCyr1NjgOr49iQVs="
if not FIELD_ENCRYPTION_KEY.strip() or DEV_FIELD_ENCRYPTION_KEY in FIELD_ENCRYPTION_KEY:
    raise ImproperlyConfigured("FIELD_ENCRYPTION_KEY must be set to a production Fernet key.")

DEBUG = False

ALLOWED_HOSTS = required_list("ALLOWED_HOSTS")
CSRF_TRUSTED_ORIGINS = required_list("CSRF_TRUSTED_ORIGINS")
CORS_ALLOWED_ORIGINS = required_list("CORS_ALLOWED_ORIGINS")

# Render terminates TLS at its proxy and forwards X-Forwarded-Proto.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_SSL_REDIRECT = True
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
SESSION_COOKIE_HTTPONLY = True
# The frontend reads the CSRF token from GET /api/support/csrf, not the cookie.
CSRF_COOKIE_HTTPONLY = True

X_FRAME_OPTIONS = "DENY"
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"

# One reverse proxy (Render) sits in front of the app; used to find the client
# IP for login/register throttling. Override with DRF_NUM_PROXIES if that changes.
REST_FRAMEWORK = {
    **REST_FRAMEWORK,
    "NUM_PROXIES": env.int("DRF_NUM_PROXIES", default=1),
}

SECURE_HSTS_SECONDS = 31536000
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_HSTS_PRELOAD = True

EMAIL_BACKEND = env(
    "EMAIL_BACKEND",
    default="core.email_backends.ResendEmailBackend",
)

# Serve collected static files in production.
# WhiteNoise goes right after SecurityMiddleware, as its docs require.
_SECURITY = BASE_MIDDLEWARE.index("django.middleware.security.SecurityMiddleware") + 1
MIDDLEWARE = [
    *BASE_MIDDLEWARE[:_SECURITY],
    "whitenoise.middleware.WhiteNoiseMiddleware",
    *BASE_MIDDLEWARE[_SECURITY:],
]

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

STORAGES = {
    "default": {
        "BACKEND": "django.core.files.storage.FileSystemStorage",
    },
    "staticfiles": {
        "BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage",
    },
}

# Frontend and backend may be hosted on separate domains.
AUTH_REFRESH_COOKIE = {
    **AUTH_REFRESH_COOKIE,  # noqa: F405
    "samesite": env("AUTH_REFRESH_COOKIE_SAMESITE", default="None"),
    "secure": True,
}

SESSION_COOKIE_SAMESITE = env(
    "SESSION_COOKIE_SAMESITE",
    default="None",
)
CSRF_COOKIE_SAMESITE = env(
    "CSRF_COOKIE_SAMESITE",
    default="None",
)

