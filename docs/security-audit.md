# Object-level permission audit (KAN-73)

Inventory of every HTTP API endpoint in `backend/`, with the permission
classes and the object-level (ownership) check of each one. The goal is to
rule out IDOR (insecure direct object reference): a user must never read or
change another user's object by changing an id in the URL.

Audit date: 2026-12-05, against `main` at `7962221`.

## Rules checked

- **Customers** see only their own objects. The queryset is filtered by
  `request.user` *before* the lookup, so a foreign id answers `404`, never
  `403`. A `403` would confirm that the id exists.
- **Managers** see only what their role needs:
  - product manager: deliveries, order status, comment moderation, products,
    categories, stock, invoice PDFs (Req 12, used by the Deliveries and
    Invoices pages);
  - sales manager: refunds, prices, discounts, invoice PDFs;
  - support agent: read-only customer context of support conversations.
- A user without the required role gets `403`; an anonymous user gets `401`
  (see `docs/role-matrix.md`).

Column "Object check": **yes** = the object is looked up inside a queryset
scoped to the caller; **n.a.** = no user-owned object is addressed (public
data, role-wide queue, or the caller's own singleton resolved from
`request.user`).

## Endpoint inventory

### accounts (`/api/auth/`)

| Method | Path | View | Permission | Object check | Notes |
| --- | --- | --- | --- | :---: | --- |
| POST | `/api/auth/register` | `RegisterView` | `AllowAny` | n.a. | Throttled. |
| POST | `/api/auth/login` | `LoginView` | `AllowAny` | n.a. | Throttled, generic errors. |
| POST | `/api/auth/refresh` | `RefreshView` | `AllowAny` | n.a. | Refresh token from cookie. |
| POST | `/api/auth/logout` | `LogoutView` | `AllowAny` | n.a. | Blacklists own refresh token. |
| POST | `/api/auth/password-reset` | `PasswordResetRequestView` | `AllowAny` | n.a. | Same answer for known and unknown emails. |
| POST | `/api/auth/password-reset/confirm` | `PasswordResetConfirmView` | `AllowAny` | n.a. | uid + single-use reset token. |
| GET | `/api/auth/me` | `MeView` | `IsAuthenticated` | n.a. | Always `request.user`. |

### core, payments

| Method | Path | View | Permission | Object check | Notes |
| --- | --- | --- | --- | :---: | --- |
| GET | `/api/health` | `health` | `AllowAny` | n.a. | |
| POST | `/api/payments/mock` | `MockPaymentView` | `IsCustomer` | n.a. | Token is created for `request.user`. |

### catalog

| Method | Path | View | Permission | Object check | Notes |
| --- | --- | --- | --- | :---: | --- |
| GET | `/api/products/`, `/api/products/{id}/` | `ProductViewSet` | `AllowAny` | n.a. | Public catalog. |
| GET | `/api/categories/`, `/api/categories/{id}/` | `CategoryViewSet` | `AllowAny` | n.a. | Public. |
| GET, POST | `/api/manage/products` | `ManageProductViewSet` | `IsProductManager` | n.a. | Store-wide data. |
| GET, PUT, PATCH, DELETE | `/api/manage/products/{id}` | `ManageProductViewSet` | `IsProductManager` | n.a. | Store-wide data. |
| PATCH | `/api/manage/products/{id}/stock` | `ManageProductViewSet.stock` | `IsProductManager` | n.a. | |
| GET, POST | `/api/manage/categories` | `ManageCategoryViewSet` | `IsProductManager` | n.a. | |
| GET, PUT, PATCH, DELETE | `/api/manage/categories/{id}` | `ManageCategoryViewSet` | `IsProductManager` | n.a. | |
| GET | `/api/manage/pricing` | `SalesPricingViewSet` | `IsSalesManager` | n.a. | |
| PATCH | `/api/manage/products/{id}/price` | `PriceUpdateView` | `IsSalesManager` | n.a. | |
| GET, POST | `/api/manage/discounts` | `DiscountViewSet` | `IsSalesManager` | n.a. | |
| GET, DELETE | `/api/manage/discounts/{id}` | `DiscountViewSet` | `IsSalesManager` | n.a. | |

### cart, wishlist

| Method | Path | View | Permission | Object check | Notes |
| --- | --- | --- | --- | :---: | --- |
| GET, PUT, DELETE | `/api/cart` | `CartView` | `IsCustomer` | yes | Cart resolved from `request.user`; no id in URL. |
| POST | `/api/cart/merge` | `CartMergeView` | `IsCustomer` | yes | Same. |
| GET, POST | `/api/wishlist` | `WishlistView` | `IsCustomer` | yes | Filtered by `user=request.user`. |
| DELETE | `/api/wishlist/{product_id}` | `WishlistItemView` | `IsCustomer` | yes | `get_object_or_404(user=request.user, ...)` → 404. |

### orders, deliveries, refunds

| Method | Path | View | Permission | Object check | Notes |
| --- | --- | --- | --- | :---: | --- |
| POST | `/api/checkout` | `CheckoutView` | `IsCustomer` | yes | Payment token must belong to `request.user` (400 otherwise). |
| GET | `/api/orders` | `CustomerOrderListView` | `IsCustomer` | yes | `filter(user=request.user)`. |
| GET | `/api/orders/{id}` | `CustomerOrderDetailView` | `IsCustomer` | yes | Scoped queryset → 404. |
| POST | `/api/orders/{id}/cancel` | `CustomerOrderCancelView` | `IsCustomer` | yes | `get(pk=..., user=user)` → 404. |
| POST | `/api/orders/{id}/items/{item_id}/refund` | `CustomerRefundRequestView` | `IsCustomer` | yes | Order scoped to user, item scoped to order → 404. |
| GET | `/api/refunds` | `CustomerRefundListView` | `IsCustomer` | yes | `filter(order_item__order__user=request.user)`. |
| GET | `/api/deliveries` | `DeliveryListView` | `IsProductManager` | n.a. | Role-wide queue. |
| PATCH | `/api/deliveries/{id}/complete` | `DeliveryCompleteView` | `IsProductManager` | n.a. | Role-wide. |
| PATCH | `/api/orders/{id}/status` | `OrderStatusView` | `IsProductManager` | n.a. | Role-wide. |
| GET | `/api/manage/refunds` | `ManageRefundListView` | `IsSalesManager` | n.a. | Role-wide queue. |
| GET, PATCH | `/api/manage/refunds/{id}` | `ManageRefundDetailView` | `IsSalesManager` | n.a. | Role-wide. |

### invoices

| Method | Path | View | Permission | Object check | Notes |
| --- | --- | --- | --- | :---: | --- |
| GET | `/api/manage/invoices`, `/api/manage/invoices/export.pdf` | `ManageInvoiceListView`, `ManageInvoiceExportView` | `IsSalesManager \| IsProductManager` | n.a. | KAN-78, added after this audit. Role-wide; export is audit-logged. |
| GET | `/api/invoices/{id}/pdf` | `InvoicePDFView` | `IsAuthenticated` + role check | yes | **Fixed (G1).** Customer: own invoices only, foreign → 404. Sales and product manager: all. Support agent: 403. |

### reviews (ratings, comments)

| Method | Path | View | Permission | Object check | Notes |
| --- | --- | --- | --- | :---: | --- |
| GET, PUT | `/api/products/{id}/my-rating/` | `MyRatingView` | `IsCustomer` | yes | Filtered by `user=request.user`. |
| GET | `/api/products/{id}/comments/` | `ProductCommentsView` | `AllowAny` | n.a. | Approved comments only. |
| POST | `/api/products/{id}/comments/` | `ProductCommentsView` | `IsCustomer` | yes | Created for `request.user`; needs a delivered order. |
| GET | `/api/products/{id}/comments/mine/` | `MyProductCommentsView` | `IsCustomer` | yes | Filtered by `user=request.user`. |
| GET | `/api/manage/comments/` | `ModerationQueueView` | `IsProductManager` | n.a. | Role-wide queue. |
| PATCH | `/api/manage/comments/{id}/approve/`, `/reject/` | `ApproveCommentView`, `RejectCommentView` | `IsProductManager` | n.a. | Role-wide. |

### chat (support)

| Method | Path | View | Permission | Object check | Notes |
| --- | --- | --- | --- | :---: | --- |
| GET | `/api/support/csrf` | `csrf_token` | (plain Django view) | n.a. | Sets the CSRF cookie for guests. |
| POST | `/api/support/conversations` | `ConversationCreateView` | `AllowAny` + customer check | yes | Returns the caller's own conversation (user or guest session). |
| POST | `/api/support/conversations/{id}/ticket` | `ConversationTicketView` | `AllowAny` + `can_access` | yes | **Fixed (G2).** Foreign conversation → 404. |
| GET | `/api/manage/support/conversations` | `SupportConversationListView` | `IsSupportAgent` | n.a. | Role-wide. |
| GET | `/api/support/conversations/{id}/context` | `SupportConversationContextView` | `IsSupportAgent` | n.a. | Read-only customer context (cart, last 5 orders, wishlist). |
| WS | `/ws/support/{id}/` | `chat.consumers` | signed ticket + `can_access` | yes | Not HTTP; a denied socket is closed with code 4403. Only reachable with a ticket, which now 404s for foreign ids. |

### audit (KAN-85, added after this audit)

| Method | Path | View | Permission | Object check | Notes |
| --- | --- | --- | --- | :---: | --- |
| GET | `/api/manage/audit-log` | `AuditLogListView` | `IsSalesManager \| IsProductManager` | n.a. | Read-only, paginated, role-wide. |

### Other

| Method | Path | Notes |
| --- | --- | --- |
| any | `/admin/` | Django admin, staff session only. Out of scope. |
| GET | `/chat-test/`, `/support-test/` | Template pages, only when `DEBUG=True`. |

## Gaps found and fixed

| Id | Location | Problem | Fix |
| --- | --- | --- | --- |
| G1 | `backend/invoices/views.py` (`InvoicePDFView.get`) | The invoice was loaded by id first and ownership was checked afterwards, so another customer's invoice answered `403` while an unknown id answered `404`. This confirmed which invoice ids exist (invoice ids are sequential). Support agents could probe ids the same way. | Role is checked before the lookup; customers look up inside `Invoice.objects.filter(order__user=request.user)` → foreign id is `404`. Support agents get `403` without a lookup. |
| G2 | `backend/chat/views.py` (`ConversationTicketView.post`) | A foreign conversation answered `403`, an unknown one `404`. | Answers `404` when `can_access` is false. Impact was low (UUID ids), fixed for consistency. |

No other endpoint returned or changed a foreign user-owned object.

## Tests

`backend/accounts/test_object_permissions.py` covers, per object type:
user A cannot read or change user B's order, order item (refund), refund
request, invoice, conversation, wishlist item, cart, rating, comment and
payment token; customers and each manager role get `403` on the other roles'
endpoints; anonymous callers get `401`.
