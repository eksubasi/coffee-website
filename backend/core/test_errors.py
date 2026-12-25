"""KAN-102: consistent API error format, request ids and structured logging."""

import json
import logging

import pytest
from django.http import HttpResponse
from django.test import override_settings
from django.urls import include, path
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.test import APIClient
from rest_framework.throttling import BaseThrottle
from rest_framework.views import APIView

from accounts.models import User
from core.logging import JsonFormatter
from core.request_id import RequestContextFilter

# --- Test-only views, mounted through this module as ROOT_URLCONF ---------------


class BoomView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        raise RuntimeError("secret internal detail")


def plain_boom(request):
    raise RuntimeError("secret internal detail")


class AlwaysThrottled(BaseThrottle):
    def allow_request(self, request, view):
        return False

    def wait(self):
        return 42


class ThrottledView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [AlwaysThrottled]

    def get(self, request):
        return Response({"ok": True})


class ConflictView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        return Response({"detail": "Already taken.", "problems": [1]}, status=409)


class OkView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        return HttpResponse("ok")


handler404 = "core.errors.json_404"
handler500 = "core.errors.json_500"

urlpatterns = [
    path("api/test/boom", BoomView.as_view()),
    path("api/test/plain-boom", plain_boom),
    path("api/test/throttled", ThrottledView.as_view()),
    path("api/test/conflict", ConflictView.as_view()),
    path("api/test/ok", OkView.as_view()),
    path("", include("config.urls")),
]

use_test_urls = override_settings(ROOT_URLCONF="core.test_errors", DEBUG=False)


def assert_envelope(response, status, code):
    assert response.status_code == status
    assert response["Content-Type"].startswith("application/json")
    body = response.json()
    assert set(body) == {"error"}
    error = body["error"]
    assert set(error) == {"code", "message", "details", "request_id"}
    assert error["code"] == code
    assert isinstance(error["message"], str) and error["message"]
    assert error["request_id"] == response["X-Request-ID"]
    return error


# --- 500: never a stack trace ---------------------------------------------------


@use_test_urls
def test_unhandled_exception_in_api_view_returns_500_envelope(db, caplog):
    with caplog.at_level(logging.ERROR, logger="core.errors"):
        response = APIClient().get("/api/test/boom")

    error = assert_envelope(response, 500, "server_error")
    content = response.content.decode()
    assert "Traceback" not in content
    assert "secret internal detail" not in content
    assert "RuntimeError" not in content
    assert error["details"] is None
    # The traceback goes to the log instead, tagged with the same request id.
    record = next(r for r in caplog.records if r.name == "core.errors")
    assert record.exc_info is not None


@use_test_urls
def test_unhandled_exception_outside_drf_returns_500_envelope(db):
    client = APIClient(raise_request_exception=False)
    response = client.get("/api/test/plain-boom")
    assert response.status_code == 500
    body = response.json()
    assert body["error"]["code"] == "server_error"
    assert "secret internal detail" not in response.content.decode()


# --- Status mapping -------------------------------------------------------------


@pytest.mark.django_db
def test_400_validation_error_has_field_details():
    response = APIClient().post("/api/auth/register", {"email": "not-an-email"}, format="json")
    error = assert_envelope(response, 400, "validation_error")
    assert "email" in error["details"]


@pytest.mark.django_db
def test_401_when_not_logged_in():
    error = assert_envelope(APIClient().get("/api/orders"), 401, "not_authenticated")
    assert error["details"] is None


@pytest.mark.django_db
def test_401_with_a_bad_token_keeps_the_token_code():
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION="Bearer not-a-token")
    assert_envelope(client.get("/api/orders"), 401, "token_not_valid")


@pytest.mark.django_db
def test_403_for_the_wrong_role():
    client = APIClient()
    client.force_authenticate(User.objects.create_user(email="c@errors.test", password="x"))
    assert_envelope(client.get("/api/manage/products"), 403, "permission_denied")


@pytest.mark.django_db
def test_404_from_a_drf_view():
    assert_envelope(APIClient().get("/api/products/999999/"), 404, "not_found")


@use_test_urls
def test_404_for_an_unknown_api_path(db):
    assert_envelope(APIClient().get("/api/no-such-endpoint"), 404, "not_found")


@use_test_urls
def test_409_built_by_hand_is_wrapped(db):
    error = assert_envelope(APIClient().get("/api/test/conflict"), 409, "conflict")
    assert error["message"] == "Already taken."
    assert error["details"] == {"problems": [1]}


@use_test_urls
def test_429_has_retry_after(db):
    error = assert_envelope(APIClient().get("/api/test/throttled"), 429, "throttled")
    assert error["details"] == {"retry_after": 42}


@pytest.mark.django_db
def test_405_method_not_allowed():
    assert_envelope(APIClient().delete("/api/products/"), 405, "method_not_allowed")


@pytest.mark.django_db
def test_health_body_is_not_wrapped():
    response = APIClient().get("/api/health")
    assert response.json()["status"] == "ok"


# --- Request id -----------------------------------------------------------------


@use_test_urls
def test_request_id_is_created_when_missing(db):
    response = APIClient().get("/api/test/ok")
    assert len(response["X-Request-ID"]) == 32


@use_test_urls
def test_valid_incoming_request_id_is_echoed(db):
    response = APIClient().get("/api/test/ok", HTTP_X_REQUEST_ID="client-abc.123")
    assert response["X-Request-ID"] == "client-abc.123"


@pytest.mark.parametrize("bad", ["has space", "x" * 129, "<script>", "a\nb"])
@use_test_urls
def test_unsafe_incoming_request_id_is_replaced(db, bad):
    response = APIClient().get("/api/test/ok", HTTP_X_REQUEST_ID=bad)
    assert response["X-Request-ID"] != bad
    assert len(response["X-Request-ID"]) == 32


@use_test_urls
def test_error_body_and_header_share_the_incoming_request_id(db):
    response = APIClient().get("/api/test/conflict", HTTP_X_REQUEST_ID="trace-1")
    assert response.json()["error"]["request_id"] == "trace-1"


# --- Structured logging ---------------------------------------------------------


@pytest.mark.django_db
def test_access_log_line_has_request_context(caplog):
    user = User.objects.create_user(email="logged@errors.test", password="x")
    client = APIClient()
    client.force_authenticate(user)
    with caplog.at_level(logging.INFO, logger="core.access"):
        response = client.get("/api/orders?secret=1", HTTP_X_REQUEST_ID="log-1")

    record = next(r for r in caplog.records if r.name == "core.access")
    RequestContextFilter().filter(record)
    line = json.loads(JsonFormatter().format(record))
    assert line["request_id"] == "log-1"
    assert line["user_id"] == user.pk
    assert line["path"] == "/api/orders"  # no query string
    assert line["status"] == response.status_code == 200
    assert line["method"] == "GET"
    assert isinstance(line["duration_ms"], float)
    assert "logged@errors.test" not in json.dumps(line)


def test_formatter_writes_only_whitelisted_fields():
    record = logging.LogRecord("x", logging.INFO, __file__, 1, "hello", None, None)
    record.email = "someone@example.com"
    record.tax_id = "12345678901"
    record.request_id = "r-1"
    line = json.loads(JsonFormatter().format(record))
    assert line["message"] == "hello"
    assert line["request_id"] == "r-1"
    assert "email" not in line and "tax_id" not in line
    assert "someone@example.com" not in json.dumps(line)
