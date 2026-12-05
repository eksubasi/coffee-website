# settings

Environment-split Django settings.

- `base.py`: shared settings; reads secrets and URLs from the environment.
- `dev.py`: local development (DEBUG on, Vite CORS origins, console email).
- `prod.py`: production (DEBUG off, hosts and origins required from env, secret key length check, HTTPS, HSTS, secure cookies, security headers). Checklist: `docs/security.md`.
