# core

Cross-cutting API endpoints that do not belong to a domain app.

- `GET /api/health`: service liveness and database connectivity check.
- `fields.py`: `EncryptedTextField`, a Fernet-encrypted text field (KAN-85).

## Error format and request logging (KAN-102)

Every API error body has one shape:

```json
{"error": {"code": "validation_error", "message": "...", "details": {"email": ["..."]}, "request_id": "..."}}
```

| Status | `code` (default) |
| --- | --- |
| 400 | `validation_error` / `bad_request` |
| 401 | `not_authenticated` (or the exception's own code, e.g. `token_not_valid`) |
| 403 | `permission_denied` |
| 404 | `not_found` |
| 409 | `conflict` |
| 429 | `throttled` (`details.retry_after` in seconds) |
| 500 | `server_error` (never a traceback; the traceback is logged) |

- `errors.py`: DRF `EXCEPTION_HANDLER`, `ErrorEnvelopeMiddleware` (wraps error
  bodies views build by hand) and JSON `handler404`/`handler500` for `/api/`.
  A response can opt out with `response.error_envelope = False` (health check).
- `request_id.py`: `RequestIdMiddleware` reads `X-Request-ID` (letters, digits,
  `.`, `_`, `-`, max 128) or creates one, echoes it in the response and writes
  one `core.access` log line per request.
- `logging.py`: JSON formatter. Only `request_id`, `user_id`, `method`, `path`
  (no query string), `status` and `duration_ms` are added to the message, so
  personal data such as emails or tax ids is not logged.
- `testing.py`: helpers for tests that inspect error bodies.
