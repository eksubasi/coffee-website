# Sprint 3 — Review results

Date: 11 Dec 2026 · Environment: deployed app (brewnook.onrender.com, Neon Postgres 16)

## Review: features shown

| Feature | Result | Notes |
|---------|--------|-------|
| Ratings and comments (Req 5) | ✅ Done | Only delivered products can be rated/commented; rating shows immediately (#37) |
| Comment approval by product manager | ✅ Done | Manage → Comments; comment visible after approval (#42) |
| Product manager panel | ✅ Done | Products, categories & stock, deliveries, comments, invoices |
| Wishlist | ✅ Done | Add/remove, wishlist page (#49) |
| Cancel order | ✅ Done | Processing orders can be cancelled, stock restored |
| Refunds and discounts | ✅ Done | Refund request flow, discounted prices (#49) |
| Chat MVP | ✅ Done | Customer ↔ support agent chat with history |

## Progress demo rehearsal (KAN-71)

- Script: `docs/progress-demo.md` (Req 1, 3, 4, 5, 7, 9)
- Data prepared with `python manage.py demo_reset` (4 role accounts, delivered demo order, `DEMO_INBOX_EMAIL` reset)
- Result: **all 7 steps passed in 5 minutes**, invoice email received, no manual database fixes

## Bug bash #2 (KAN-72)

| Bug | Severity | Status |
|-----|----------|--------|
| No rating/comment UI on product page | Blocker | ✅ Fixed (#37) |
| Comment approval page missing | Blocker | ✅ Fixed (#42) |
| Orders page shows "1 items" | Low | ✅ Fixed |
| Successful logins are throttled after a few attempts | High | Open |
| Cancelled order's invoice is not marked as cancelled | Low | Open |

0 open blockers at the progress demo.

Still open from bug bash #1: login email is case-sensitive, payment token can be reused, backend accepts empty name / invalid tax ID, review URLs without trailing slash return 500.