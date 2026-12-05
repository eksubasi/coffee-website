# invoices

Invoices created at checkout (one per order), their PDF and email.

- `models.py`: `Invoice`, a snapshot of the order and customer at checkout.
- `services.py`: `create_invoice()`; `email.py`: sends the invoice after checkout.
- `pdf.py`: `render_invoice_pdf()` (single invoice, ReportLab).
- `views.py`: `GET /api/invoices/{id}/pdf`. Customers get their own invoices
  (others' are 404), sales and product managers get all, support agents 403.
- `manage_views.py` (KAN-78): for sales and product managers
  - `GET /api/manage/invoices?from=YYYY-MM-DD&to=YYYY-MM-DD`: invoices issued
    in the range (both days included, UTC dates), newest first, paginated.
  - `GET /api/manage/invoices/export.pdf?from=…&to=…`: one merged PDF of the
    range, oldest first, at most 500 invoices; logged as `invoice.export` in
    the audit log. Missing, invalid or reversed dates, an empty range and
    more than 500 invoices answer 400.
