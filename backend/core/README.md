# core

Cross-cutting API endpoints that do not belong to a domain app.

- `GET /api/health`: service liveness and database connectivity check.
- `fields.py`: `EncryptedTextField`, a Fernet-encrypted text field (KAN-85).
