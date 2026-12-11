# reports

Read-only financial reports for sales managers. No models: figures are
aggregated in the database from `orders` (orders, order items, refunds) and
`catalog` (product cost).

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/manage/reports/revenue?from=YYYY-MM-DD&to=YYYY-MM-DD&bucket=day\|week\|month` | Revenue and profit/loss per bucket and in total (KAN-79) |

- `views.py`: `RevenueReportView`. The module docstring defines every figure
  (revenue, refund_total, cost, profit, order_count) and the bucket rules.
- `tests.py`: exact totals for a known fixture, refunds, the 50% cost rule,
  cancelled orders, range edges, week/month buckets, validation, roles, audit.

Access: sales managers only (401 anonymous, 403 other roles). Each report is
logged in the audit log as `report.revenue`.
