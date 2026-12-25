"""KAN-102: request ids and structured request logging.

RequestIdMiddleware reads X-Request-ID from the request (or creates one),
keeps it in a context variable for the duration of the request, echoes it in
the response header and writes one access log line per request.
RequestContextFilter copies the id onto every log record.
"""

import contextvars
import logging
import re
import time
import uuid

HEADER = "X-Request-ID"
# Only accept short, simple ids from clients; anything else is replaced.
VALID_ID = re.compile(r"^[A-Za-z0-9._-]{1,128}$")

_request_id = contextvars.ContextVar("request_id", default=None)
_user_id = contextvars.ContextVar("user_id", default=None)

access_logger = logging.getLogger("core.access")


def get_request_id():
    return _request_id.get()


def _incoming_id(request):
    candidate = request.headers.get(HEADER, "")
    return candidate if VALID_ID.match(candidate) else uuid.uuid4().hex


def _user_pk(request):
    user = getattr(request, "user", None)
    return user.pk if user is not None and user.is_authenticated else None


class RequestIdMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request_id = _incoming_id(request)
        request.request_id = request_id
        token = _request_id.set(request_id)
        started = time.monotonic()
        try:
            response = self.get_response(request)
            response[HEADER] = request_id
            # DRF authenticates (JWT) inside the view and then sets
            # request.user on the Django request, so it is known here.
            user_token = _user_id.set(_user_pk(request))
            try:
                access_logger.info(
                    "%s %s %s",
                    request.method,
                    request.path,
                    response.status_code,
                    extra={
                        "method": request.method,
                        "path": request.path,  # no query string: it may contain personal data
                        "status": response.status_code,
                        "duration_ms": round((time.monotonic() - started) * 1000, 1),
                    },
                )
            finally:
                _user_id.reset(user_token)
            return response
        finally:
            _request_id.reset(token)


class RequestContextFilter(logging.Filter):
    """Adds request_id and user_id to every record (None outside a request)."""

    def filter(self, record):
        if not hasattr(record, "request_id"):
            record.request_id = _request_id.get()
        if not hasattr(record, "user_id"):
            record.user_id = _user_id.get()
        return True
