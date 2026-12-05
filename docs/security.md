# Security checklist

Production security settings and checks. Settings live in
`backend/config/settings/prod.py`; tests in
`backend/config/test_prod_settings.py`. The endpoint permission audit is in
`security-audit.md`.

## Production settings (KAN-84)

- [x] `DEBUG = False`.
- [x] `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `CORS_ALLOWED_ORIGINS` read from
      the environment; startup fails (`ImproperlyConfigured`) if any is missing
      or empty.
- [x] `SECRET_KEY` from the environment; startup fails if it is shorter than
      32 characters. `check --deploy` additionally warns below 50 characters,
      so use 50+ (e.g. `python -c "import secrets; print(secrets.token_urlsafe(50))"`).
- [x] HTTPS: `SECURE_SSL_REDIRECT = True`,
      `SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")` (Render
      terminates TLS at its proxy).
- [x] HSTS: `SECURE_HSTS_SECONDS = 31536000`, include subdomains, preload.
- [x] Cookies: session and CSRF cookies `Secure` and `HttpOnly`; `SameSite`
      from env (default `None`, because frontend and API are on different
      domains). The refresh-token cookie is `Secure` + `HttpOnly`.
- [x] `X_FRAME_OPTIONS = "DENY"`, `SECURE_CONTENT_TYPE_NOSNIFF = True`,
      `SECURE_REFERRER_POLICY = "same-origin"`.
- [x] DRF `NUM_PROXIES` defaults to `1` in production (Render's proxy);
      override with `DRF_NUM_PROXIES`.
- [x] `python manage.py check --deploy --fail-level WARNING` exits 0 with a
      sample production environment (tested in CI).

## Required production environment variables

| Variable | Example | Notes |
| --- | --- | --- |
| `DJANGO_SETTINGS_MODULE` | `config.settings.prod` | Set by `build.sh` / `start.sh`. |
| `SECRET_KEY` | 50+ random characters | Min 32 enforced. |
| `DATABASE_URL` | `postgres://...` | |
| `ALLOWED_HOSTS` | `api.example.com` | Comma-separated. |
| `CSRF_TRUSTED_ORIGINS` | `https://app.example.com` | Comma-separated, with scheme. |
| `CORS_ALLOWED_ORIGINS` | `https://app.example.com` | Comma-separated, with scheme. |
| `DRF_NUM_PROXIES` | `1` | Optional. |
| `FIELD_ENCRYPTION_KEY` | Fernet key | Required (KAN-85). Startup fails if missing or equal to the dev key. Losing it makes encrypted data unreadable: keep a backup. |

## Sensitive data at rest and audit log (KAN-85)

- [x] `User.tax_id` and `User.home_address` are encrypted with Fernet
      (`core.fields.EncryptedTextField`); migration
      `accounts/0002_encrypt_sensitive_fields` encrypts existing rows (and
      decrypts them again when reversed).
- [x] Key rotation: `FIELD_ENCRYPTION_KEY=new,old` (first key encrypts, all decrypt).
- [x] API output unchanged in shape; `tax_id` is masked except its last 2
      characters.
- [x] Manager write actions are logged to `audit.AuditLog`
      (`GET /api/manage/audit-log`, sales and product managers, read-only).
      Encrypted fields are never copied into audit entries.
- [ ] OPEN: `invoices.Invoice.tax_id` and `billing_address` are a plain-text
      copy made at checkout (invoice snapshot). Encrypting them is a separate
      decision for the invoices owner.

## Dependency audit (2026-12-05)

- [x] `pip-audit -r backend/requirements.txt`: no known vulnerabilities.
- [x] `npm audit` (frontend): 2 findings, both in dev-only transitive
      dependencies of ESLint (`npm audit --omit=dev`: 0 findings). Fixed with
      `npm audit fix --package-lock-only` (lockfile only, `package.json`
      unchanged):
  - `cross-spawn` 7.0.6 → 7.1.2 (critical; GHSA-ghv9-86vm-4v8m,
    GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f; Windows command/argument injection).
  - `minimatch` 11.0.9 → 11.0.10 (low; GHSA-3924-r96c-gp9w).
  - After the fix `npm audit` reports 0 vulnerabilities; `npm ci`, lint,
    build and tests pass.
- [ ] OPEN: Dependabot alerts are disabled for the repository. Enabling them
      needs a repository admin.

## Related

- [x] Object-level permissions (IDOR) audit: `security-audit.md` (KAN-73).
- [x] Login throttling and generic auth errors (PR #30).
