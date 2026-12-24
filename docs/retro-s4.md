# Sprint 4 — Review results

Date: 24 Dec 2026 · Environment: local (Daphne + PostgreSQL 16 + Redis), data from `demo_reset`

## Review demo: results

| # | Flow | Result | Notes |
|---|------|--------|-------|
| 1 | Discount campaign → wishlist email | ⚠️ Backend only | Campaign API works (rate 1–99 %, future end date, overlapping campaigns use the higher rate); customers with the product on their wishlist get the "Brewnook discounts on your wishlist" email. **No UI:** Manage → Pricing & discounts is "coming soon". |
| 2 | Invoice range | ✅ Done | Manage → Invoices filters by date range; wrong ranges are rejected. |
| 3 | Revenue chart | ⚠️ Backend only | Revenue / cost / profit report API works by day, week or month. **No UI:** Manage → Revenue & profit is "coming soon", so there is no chart. |
| 4 | Refund round-trip | ⚠️ Partly | Customer can request a refund on a delivered item (UI). Approval works in the API (needs "product received"), stock is restored and the customer gets an email. **No UI** for the sales manager: Manage → Returns & refunds is "coming soon". |
| 5 | Chat queue | ✅ Done | Guests and customers open a conversation, it appears in the support agent's queue. |
| 6 | Chat attachments | ❌ Missing | Messages are text only; no attachment support in backend or UI. |

## Testing in Sprint 4

- **Load / concurrency test (KAN-92):** 10 parallel checkouts of the last item → exactly 1 order,
  9 rejected, 0 errors; 50 browsing users, 13,270 requests, 0 failures, p95 110 ms.
  See `docs/load-test.md`. The race test also runs in CI.
- **Bug bash #3 (KAN-93):** sales manager flows, refunds, chat and security checked.
  Backend validation and role checks held for every invalid input tried
  (prices, discount rates, refund quantities, double decisions, date ranges,
  other users' orders, staff-only endpoints, role in register). 5 bugs filed:

| Bug | Severity |
|-----|----------|
| Pricing & discounts page not built | Blocker |
| Revenue & profit page (chart) not built | Blocker |
| Returns & refunds approval page not built | Blocker |
| Chat attachments not supported | High |
| Support agent gets 403 on a customer's invoice PDF | Low |

Still open from earlier bug bashes: login email is case-sensitive, backend accepts empty name /
invalid tax ID at registration, successful logins are throttled.

## Final demo scope (Sprint 5)

To show the final demo end to end, these must be done:

1. The three sales-manager pages (pricing & discounts, revenue chart, refund approval).
2. Chat attachments.
3. The three open auth bugs above.

Everything else in the review demo already works.
