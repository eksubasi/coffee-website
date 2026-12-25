"""KAN-102: one error format for the whole API.

Every error response body is

    {"error": {"code": "<snake_case>", "message": "...", "details": {...} | null,
               "request_id": "..."}}

- api_exception_handler (REST_FRAMEWORK["EXCEPTION_HANDLER"]) builds it for
  every exception raised in a DRF view, including unexpected ones (500, never
  a stack trace).
- ErrorEnvelopeMiddleware wraps error bodies that views return by hand
  (Response({"detail": ...}, status=409)) into the same shape.
- json_404 / json_500 cover /api/ paths outside DRF views.
"""

import logging

from django.http import JsonResponse
from django.views import defaults
from rest_framework import exceptions, status
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response
from rest_framework.views import exception_handler, set_rollback

from .request_id import get_request_id

logger = logging.getLogger("core.errors")

# Fallback code for each status when the exception does not carry its own.
STATUS_CODES = {
    400: "bad_request",
    401: "not_authenticated",
    403: "permission_denied",
    404: "not_found",
    405: "method_not_allowed",
    406: "not_acceptable",
    409: "conflict",
    413: "payload_too_large",
    415: "unsupported_media_type",
    429: "throttled",
    500: "server_error",
    503: "service_unavailable",
}

DEFAULT_MESSAGES = {
    400: "The request is not valid.",
    500: "Something went wrong on our side. Please try again later.",
}


def code_for_status(status_code):
    if status_code in STATUS_CODES:
        return STATUS_CODES[status_code]
    return "client_error" if status_code < 500 else "server_error"


def envelope(code, message, details=None, request_id=None):
    return {
        "error": {
            "code": code,
            "message": message,
            "details": details or None,
            "request_id": request_id if request_id is not None else get_request_id(),
        }
    }


def is_envelope(data):
    return isinstance(data, dict) and isinstance(data.get("error"), dict) and "code" in data["error"]


def _first_message(value):
    """First human-readable string inside a DRF error structure."""
    if isinstance(value, str):
        return value
    if isinstance(value, dict):
        for item in value.values():
            found = _first_message(item)
            if found:
                return found
    if isinstance(value, (list, tuple)):
        for item in value:
            found = _first_message(item)
            if found:
                return found
    return None


def from_legacy_body(data, status_code):
    """Turn a DRF-style body ({"detail": ...} or {"field": [...]}) into the envelope."""
    code = code_for_status(status_code)
    if isinstance(data, dict):
        rest = {key: value for key, value in data.items() if key != "detail"}
        detail = data.get("detail")
        if isinstance(detail, str):
            message = detail
        else:
            message = _first_message(data) or DEFAULT_MESSAGES.get(status_code, "Request failed.")
            if status_code == 400:
                code = "validation_error"
        return envelope(code, str(message), rest or None)
    if isinstance(data, list):
        message = _first_message(data) or DEFAULT_MESSAGES.get(status_code, "Request failed.")
        return envelope("validation_error" if status_code == 400 else code, str(message),
                        {"non_field_errors": data})
    if isinstance(data, str):
        return envelope(code, data)
    return envelope(code, DEFAULT_MESSAGES.get(status_code, "Request failed."))


def _exception_code(exc, status_code):
    if isinstance(exc, exceptions.ValidationError):
        return "validation_error"
    codes = exc.get_codes() if isinstance(exc, exceptions.APIException) else None
    if isinstance(codes, str):
        return codes
    # e.g. SimpleJWT: {"detail": "token_not_valid", "messages": [...]}
    if isinstance(codes, dict) and isinstance(codes.get("detail"), str):
        return codes["detail"]
    return code_for_status(status_code)


def api_exception_handler(exc, context):
    response = exception_handler(exc, context)

    if response is None:
        # Not an APIException / Http404 / PermissionDenied: a bug. Log it with
        # the traceback, answer with a generic body (never the traceback).
        logger.exception("Unhandled exception in %s", context["view"].__class__.__name__)
        set_rollback()
        return Response(
            envelope("server_error", DEFAULT_MESSAGES[500]),
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    body = from_legacy_body(response.data, response.status_code)
    body["error"]["code"] = _exception_code(exc, response.status_code)
    if isinstance(exc, exceptions.Throttled) and exc.wait is not None:
        body["error"]["details"] = {"retry_after": int(exc.wait)}
    response.data = body
    return response


class ErrorEnvelopeMiddleware:
    """Wraps hand-built DRF error responses into the envelope (see module docstring)."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if (
            isinstance(response, Response)
            and response.status_code >= 400
            and response.data is not None
            and getattr(response, "error_envelope", True)
            and not is_envelope(response.data)
        ):
            response.data = from_legacy_body(response.data, response.status_code)
            response.content = JSONRenderer().render(response.data)
            response["Content-Type"] = "application/json"
            if response.has_header("Content-Length"):
                response["Content-Length"] = str(len(response.content))
        return response


def json_404(request, exception=None):
    """handler404: JSON envelope under /api/, Django's normal page elsewhere (admin)."""
    if not request.path.startswith("/api/"):
        return defaults.page_not_found(request, exception)
    return JsonResponse(envelope("not_found", "Not found."), status=404)


def json_500(request):
    """handler500: used only for errors outside DRF views (DEBUG=False)."""
    if not request.path.startswith("/api/"):
        return defaults.server_error(request)
    return JsonResponse(envelope("server_error", DEFAULT_MESSAGES[500]), status=500)
