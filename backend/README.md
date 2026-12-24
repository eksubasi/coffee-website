# backend

Django + Django REST Framework API for Brewnook.

| Path | Purpose |
| --- | --- |
| `config/` | Django project package: URLs, WSGI/ASGI entry points, settings |
| `accounts/` | Custom `User` model (email login, roles), JWT auth API, `seed_users` command |
| `core/` | Cross-cutting endpoints such as the health check |
| `payments/` | Mock bank endpoint and hashed card tokens |
| `orders/` | Orders, order items and deliveries (product-manager endpoints) |
| `wishlist/` | Customer wishlist: saved products API (`/api/wishlist`) |
| `reports/` | Sales-manager revenue and profit/loss report (`/api/manage/reports/revenue`) |
| `catalog/` | Products and categories: models, `seed_catalog` command, public catalog API |
| `requirements.txt` | Pinned Python dependencies |
| `.env.example` | Template for `backend/.env` (local values only) |
| `pytest.ini` | pytest configuration (uses `config.settings.dev`) |
| `conftest.py` | Shared pytest fixtures (clears the cache, and so throttle counters, around every test) |

## Settings

`manage.py` defaults to `config.settings.dev`. WSGI/ASGI default to
`config.settings.prod`. Override with `DJANGO_SETTINGS_MODULE`.

| Variable | Used by | Description |
| --- | --- | --- |
| `SECRET_KEY` | all | Django secret key |
| `DATABASE_URL` | all | PostgreSQL connection URL |
| `CORS_ALLOWED_ORIGINS` | all | Comma-separated origins (dev defaults to the Vite server on port 5173) |
| `DEMO_PASSWORD` | `seed_users` | Password for demo users (default `brewnook-demo`) |
| `ALLOWED_HOSTS` | prod | Comma-separated host names (required) |
| `AUTH_REFRESH_COOKIE_SAMESITE` | all | SameSite for the refresh cookie (default `Lax`) |
| `FRONTEND_URL` | all | Frontend base URL used in password reset links (default `http://localhost:5173`) |
| `DRF_NUM_PROXIES` | all | Trusted reverse proxies in front of the API, used to find the client IP for auth throttling (default `0` = `REMOTE_ADDR`) |

## Demo users

```bash
python manage.py seed_users
```

Creates one user per role (see `accounts/management/commands/README.md`).
Safe to run repeatedly.

## Tests

```bash
pytest
```

750 tests as of KAN-91 (Sprint 4). Notable suites:

| File | Covers |
| --- | --- |
| `accounts/test_security_matrix.py` | Every manager route from the URL conf × every role and anonymous (see `docs/role-matrix.md`) |
| `accounts/test_encryption_rotation.py` | `FIELD_ENCRYPTION_KEY` rotation, step by step |
| `catalog/tests/test_discount_campaigns.py` | Discount rounding, start/end instants, expiry vs. purchase-time prices |
| `orders/tests/test_refund_stock_and_price.py` | Refund approval restores stock; amount uses the price paid |
| `reports/tests.py` | Revenue and profit/loss report (KAN-79) |

## Invoice email

New invoices schedule PDF email delivery after the checkout transaction
commits. PDF rendering and delivery run in a background thread.

Development uses the console email backend by default. Production uses
SMTP configured through environment variables; see `.env.example`.

Delivery failures are logged without failing an already committed order.
The thread-based implementation does not provide durable retries.

Real inbox delivery must be verified using the deployed application.

## Health check

`GET /api/health` returns `{"status": "ok", "db": true}` when `SELECT 1`
succeeds against the database, and `"db": false` otherwise.

## Product catalog

### Seed data

```bash
python manage.py seed_catalog
```

Loads 7 categories and 32 products from `catalog/data/Brewnook_Product_List.xlsx`.
Safe to run again: products are matched by their `model` code, so a re-run
updates existing rows instead of creating duplicates. `popularity` is never
overwritten. Use `--file <path>` to load a different spreadsheet.

### Endpoints

All catalog endpoints are public (no login, Req 4) and read-only (`GET` only).

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/products/` | Paginated product list (12 per page) |
| `GET` | `/api/products/<id>/` | One product; `404` if it does not exist |
| `GET` | `/api/categories/` | All categories (not paginated) |

Query parameters for `/api/products/` (can be combined):

| Parameter | Example | Description |
| --- | --- | --- |
| `category` | `?category=3` | Only products in this category id; `400` if not an integer |
| `search` | `?search=kenya` | Case-insensitive match in name **or** description (Req 7) |
| `ordering` | `?ordering=-price` | `price`, `-price`, `popularity`, `-popularity` (`-` = descending); default is by name |
| `page` | `?page=2` | Page number |
| `page_size` | `?page_size=24` | Items per page, max 100 |

`popularity` (KAN-89) = units sold in the last 90 days x 3 + product views.
Cancelled orders and refunded units do not count. A view is a
`GET /api/products/<id>/`, counted once per product per session. Checkout,
cancel, refund approval and views update it immediately;
`python manage.py recompute_popularity` (run by `start.sh`) drops sales older
than 90 days.

Out-of-stock products are **not** filtered out: they still appear in lists and
search results with `"in_stock": false`, and the frontend disables
"Add to cart" (Req 7).

List response:

```json
{
  "count": 32,
  "next": "http://localhost:8000/api/products/?page=2",
  "previous": null,
  "results": [ ... ]
}
```

Product object:

```json
{
  "id": 4,
  "name": "Kenya AA Whole Bean Coffee",
  "model": "DB-KEN-250",
  "serial_number": "LOT-2609-KEN04",
  "description": "Bright acidity; notes of blackcurrant and grapefruit. Limited lot.",
  "quantity_in_stock": 0,
  "in_stock": false,
  "price": "590.00",
  "warranty_status": "No warranty",
  "warranty_months": 0,
  "distributor_name": "Duskberry Roasters (direct, in-house)",
  "distributor_contact": "supply@duskberry.example",
  "category": { "id": 1, "name": "Coffee Beans" },
  "image": "products/db-ken-250.webp",
  "brand": "Duskberry Roasters",
  "origin": "Kenya",
  "roast_date": "2026-09-15",
  "expiry_date": "2027-09-15",
  "weight_capacity": "250 g",
  "popularity": 0
}
```

Notes:

- `price` is a string (decimal) to avoid floating-point rounding.
- `cost` is internal (used for profit/loss, Req 11) and is never returned by
  the public API. If a product has no cost, 50% of the price is used.
- `roast_date`, `expiry_date` and `origin` may be `null` or empty for equipment.