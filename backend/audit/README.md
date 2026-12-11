# audit

Audit log of manager write actions (KAN-85).

- `models.py`: `AuditLog` (actor, action, target_type, target_id, before/after JSON, created_at).
- `services.py`: `snapshot()` and `record()`. Encrypted fields are never written to the log.
- `mixins.py`: `AuditMixin`, added to a manager view to log its successful writes.
- `views.py`: `GET /api/manage/audit-log` (sales and product managers, read-only, paginated).

Hooked actions: `product.create|update|partial_update|delete|stock`,
`product.price`, `discount.create|delete`, `order.status`,
`delivery.complete`, `comment.approve|reject`, `refund.approve|reject`,
`invoice.export` (KAN-78; `after` holds the date range, count and invoice ids),
`report.revenue` (KAN-79; `after` holds the range, bucket and totals).
