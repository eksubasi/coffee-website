"""KAN-84: production settings hardening.

config.settings.prod is loaded in a subprocess with a sample production
environment, because Django settings can only be configured once per process.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent

GOOD_SECRET_KEY = "k" * 20 + "ProductionSecretKey-0123456789-abcdefghij"  # 61 chars, varied

SAMPLE_PROD_ENV = {
    "DJANGO_SETTINGS_MODULE": "config.settings.prod",
    "SECRET_KEY": GOOD_SECRET_KEY,
    "ALLOWED_HOSTS": "api.example.com",
    "CSRF_TRUSTED_ORIGINS": "https://app.example.com",
    "CORS_ALLOWED_ORIGINS": "https://app.example.com",
    "DATABASE_URL": "postgres://user:pass@localhost:5432/prod_sample",
    "FIELD_ENCRYPTION_KEY": "q4zFtCw3ScdyE6P0n6Vw0r5aJ9pjJ3vT0r8eWQK4bPo=",
}

DUMP_SETTINGS = """
import json, django
django.setup()
from django.conf import settings as s
names = [
    "DEBUG", "ALLOWED_HOSTS", "CSRF_TRUSTED_ORIGINS", "CORS_ALLOWED_ORIGINS",
    "SECURE_SSL_REDIRECT", "SECURE_HSTS_SECONDS", "SECURE_HSTS_INCLUDE_SUBDOMAINS",
    "SECURE_HSTS_PRELOAD", "SECURE_PROXY_SSL_HEADER", "SESSION_COOKIE_SECURE",
    "SESSION_COOKIE_HTTPONLY", "SESSION_COOKIE_SAMESITE", "CSRF_COOKIE_SECURE",
    "CSRF_COOKIE_HTTPONLY", "CSRF_COOKIE_SAMESITE", "X_FRAME_OPTIONS",
    "SECURE_CONTENT_TYPE_NOSNIFF", "SECURE_REFERRER_POLICY",
]
data = {name: getattr(s, name) for name in names}
data["NUM_PROXIES"] = s.REST_FRAMEWORK["NUM_PROXIES"]
print(json.dumps(data))
"""


def run_python(args, **overrides):
    environment = {k: v for k, v in os.environ.items() if not k.startswith("DJANGO_")}
    environment.pop("PYTHONPATH", None)
    environment.update(SAMPLE_PROD_ENV)
    environment.update(overrides)
    return subprocess.run(
        [sys.executable, *args],
        cwd=BACKEND_DIR,
        env=environment,
        capture_output=True,
        text=True,
        timeout=120,
    )


def prod_settings(**overrides):
    result = run_python(["-c", DUMP_SETTINGS], **overrides)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout.strip().splitlines()[-1])


@pytest.fixture(scope="module")
def settings_dump():
    return prod_settings()


def test_debug_off_and_hosts_origins_from_env(settings_dump):
    assert settings_dump["DEBUG"] is False
    assert settings_dump["ALLOWED_HOSTS"] == ["api.example.com"]
    assert settings_dump["CSRF_TRUSTED_ORIGINS"] == ["https://app.example.com"]
    assert settings_dump["CORS_ALLOWED_ORIGINS"] == ["https://app.example.com"]


def test_https_and_hsts(settings_dump):
    assert settings_dump["SECURE_SSL_REDIRECT"] is True
    assert settings_dump["SECURE_HSTS_SECONDS"] == 31536000
    assert settings_dump["SECURE_HSTS_INCLUDE_SUBDOMAINS"] is True
    assert settings_dump["SECURE_HSTS_PRELOAD"] is True
    assert settings_dump["SECURE_PROXY_SSL_HEADER"] == ["HTTP_X_FORWARDED_PROTO", "https"]


def test_cookies_and_headers(settings_dump):
    for prefix in ("SESSION", "CSRF"):
        assert settings_dump[f"{prefix}_COOKIE_SECURE"] is True
        assert settings_dump[f"{prefix}_COOKIE_HTTPONLY"] is True
        assert settings_dump[f"{prefix}_COOKIE_SAMESITE"] in {"Lax", "Strict", "None"}
    assert settings_dump["X_FRAME_OPTIONS"] == "DENY"
    assert settings_dump["SECURE_CONTENT_TYPE_NOSNIFF"] is True
    assert settings_dump["SECURE_REFERRER_POLICY"] == "same-origin"


def test_num_proxies_defaults_to_one_and_is_overridable(settings_dump):
    assert settings_dump["NUM_PROXIES"] == 1
    assert prod_settings(DRF_NUM_PROXIES="2")["NUM_PROXIES"] == 2


def test_check_deploy_is_clean_with_sample_prod_env():
    result = run_python(["manage.py", "check", "--deploy", "--fail-level", "WARNING"])
    assert result.returncode == 0, result.stdout + result.stderr
    assert "no issues" in result.stdout


def test_short_secret_key_fails_at_startup():
    result = run_python(["-c", DUMP_SETTINGS], SECRET_KEY="x" * 31)
    assert result.returncode != 0
    assert "SECRET_KEY must be at least 32 characters" in result.stderr


@pytest.mark.parametrize(
    "name", ["ALLOWED_HOSTS", "CSRF_TRUSTED_ORIGINS", "CORS_ALLOWED_ORIGINS"]
)
def test_missing_host_or_origin_setting_fails_at_startup(name):
    # An empty value overrides anything in backend/.env, so this also covers "unset".
    result = run_python(["-c", DUMP_SETTINGS], **{name: ""})
    assert result.returncode != 0
    assert f"{name} must be set" in result.stderr


def test_missing_or_dev_field_encryption_key_fails_at_startup():
    from config.settings.dev import DEV_FIELD_ENCRYPTION_KEY

    for value in ("", DEV_FIELD_ENCRYPTION_KEY):
        result = run_python(["-c", DUMP_SETTINGS], FIELD_ENCRYPTION_KEY=value)
        assert result.returncode != 0
        assert "FIELD_ENCRYPTION_KEY must be set" in result.stderr
