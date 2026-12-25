# Role matrix

API access by role. Roles are defined in `backend/accounts/models.py`
(`User.Role`); permission classes live in `backend/accounts/permissions.py`.

## Rules

- **Deny by default.** `DEFAULT_PERMISSION_CLASSES` is `IsAuthenticated`.
  Every public endpoint must declare `AllowAny` explicitly.
- **Role checks are exact.** `IsCustomer`, `IsSalesManager`,
  `IsProductManager` and `IsSupportAgent` allow only active users whose
  `role` matches. Superusers get no implicit bypass.
- **Shared endpoints** combine classes: `[IsSalesManager | IsProductManager]`.
- Unauthenticated requests receive `401`; authenticated users without the
  required role receive `403`.

## Endpoints

Legend: ✅ allowed · ❌ denied (403) · 🌐 public (no login needed)

| Endpoint | Anonymous | Customer | Sales manager | Product manager | Support agent | Permission |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
| `GET /api/health` | 🌐 | 🌐 | 🌐 | 🌐 | 🌐 | `AllowAny` |
| `GET /api/products/`, `/api/products/{id}/` | 🌐 | 🌐 | 🌐 | 🌐 | 🌐 | `AllowAny` |
| `GET /api/categories/` | 🌐 | 🌐 | 🌐 | 🌐 | 🌐 | `AllowAny` |
| `POST /api/auth/register`, `login`, `refresh`, `logout` | 🌐 | 🌐 | 🌐 | 🌐 | 🌐 | `AllowAny` |
| `GET /api/auth/me` | ❌ 401 | ✅ | ✅ | ✅ | ✅ | `IsAuthenticated` |
| `POST /api/auth/password-reset`, `password-reset/confirm` (KAN-74) | 🌐 | 🌐 | 🌐 | 🌐 | 🌐 | `AllowAny` |
| `POST /api/payments/mock` (KAN-42) | ❌ 401 | ✅ | ❌ | ❌ | ❌ | `IsCustomer` |
| `GET /api/deliveries` (KAN-45) | ❌ 401 | ❌ | ❌ | ✅ | ❌ | `IsProductManager` |
| `PATCH /api/deliveries/{id}/complete` (KAN-45) | ❌ 401 | ❌ | ❌ | ✅ | ❌ | `IsProductManager` |
| `PATCH /api/orders/{id}/status` (KAN-45) | ❌ 401 | ❌ | ❌ | ✅ | ❌ | `IsProductManager` |
| `GET`, `POST /api/wishlist` (KAN-62) | ❌ 401 | ✅ | ❌ | ❌ | ❌ | `IsCustomer` |
| `DELETE /api/wishlist/{product_id}` (KAN-62) | ❌ 401 | ✅ | ❌ | ❌ | ❌ | `IsCustomer` |
| `GET`, `POST /api/manage/products`; `GET`, `PUT`, `PATCH`, `DELETE /api/manage/products/{id}` (KAN-50) | ❌ 401 | ❌ | ❌ | ✅ | ❌ | `IsProductManager` |
| `PATCH /api/manage/products/{id}/stock` (KAN-59) | ❌ 401 | ❌ | ❌ | ✅ | ❌ | `IsProductManager` |
| `GET /api/manage/invoices`, `GET /api/manage/invoices/export.pdf` (KAN-78) | ❌ 401 | ❌ | ✅ | ✅ | ❌ | `IsSalesManager \| IsProductManager` |
| `GET /api/manage/audit-log` (KAN-85) | ❌ 401 | ❌ | ✅ | ✅ | ❌ | `IsSalesManager \| IsProductManager` |
| `GET`, `POST /api/manage/categories`; `GET`, `PUT`, `PATCH`, `DELETE /api/manage/categories/{id}` (KAN-59) | ❌ 401 | ❌ | ❌ | ✅ | ❌ | `IsProductManager` |
| `GET /api/manage/reports/revenue` (KAN-79) | ❌ 401 | ❌ | ✅ | ❌ | ❌ | `IsSalesManager` |
| `GET /api/manage/comments/`; `PATCH /api/manage/comments/{id}/approve/`, `/api/manage/comments/{id}/reject/` (KAN-57) | ❌ 401 | ❌ | ❌ | ✅ | ❌ | `IsProductManager` |
| `GET /api/manage/pricing`; `PATCH /api/manage/products/{id}/price` (KAN-76) | ❌ 401 | ❌ | ✅ | ❌ | ❌ | `IsSalesManager` |
| `GET`, `POST /api/manage/discounts`; `GET`, `DELETE /api/manage/discounts/{id}` (KAN-76) | ❌ 401 | ❌ | ✅ | ❌ | ❌ | `IsSalesManager` |
| `GET /api/manage/refunds`; `GET`, `PATCH /api/manage/refunds/{id}` (KAN-82) | ❌ 401 | ❌ | ✅ | ❌ | ❌ | `IsSalesManager` |
| `GET /api/manage/support/conversations`; `GET /api/support/conversations/{id}/context` | ❌ 401 | ❌ | ❌ | ❌ | ✅ | `IsSupportAgent` |
| `POST /api/manage/support/conversations/{id}/{action}` | ❌ 401 | ❌ | ❌ | ❌ | ✅ | `IsSupportAgent` |
| `POST /api/manage/support/queue/ticket` | ❌ 401 | ❌ | ❌ | ❌ | ✅ | `IsSupportAgent` |

Rows marked with a ticket key are added by that ticket's PR.

## Planned (not implemented yet)

Responsibilities from the project README, to be mapped to endpoints when
they are built:

| Role | Responsibilities |
| --- | --- |
| Customer | Cart, checkout, profile, reviews, wishlist, order tracking |
| Product manager | Products and categories, inventory, comment moderation, deliveries |
| Sales manager | Prices and discounts, invoices, revenue and profit/loss reports, return approval |
| Support agent | Live support conversations and customer context |

## Tests

`backend/accounts/test_permissions.py` checks every role against every
role's sample endpoint (own role → 200, other roles → 403, anonymous → 401).
`backend/accounts/test_public_endpoints.py` checks that public endpoints
stay reachable without login.
`backend/accounts/test_security_matrix.py` (KAN-91) collects every manager
route from the URL conf and calls each method with every role and without
login, against the table above. A new manager route fails the test until it
is added to the test's `EXPECTED` map and to this table.