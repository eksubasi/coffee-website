# Load / concurrency test (KAN-92)

Goal: 50 users browse while 10 customers check out the last **Guatemala Antigua Whole Bean
Coffee** (model `DB-GUA-250`, id 5, stock 1) at the same moment. Exactly one order may succeed,
with no server errors.

## How to run

```bash
pip install locust requests
python manage.py demo_reset --yes                     # stock of Guatemala back to 1

# terminal 1: 50 users browsing for 9 minutes
locust -f loadtest/locustfile.py --host <URL> --headless -u 50 -r 10 -t 9m --csv loadtest/results/browse

# terminal 2: 10 simultaneous checkouts
python loadtest/checkout_race.py --host <URL>

python manage.py demo_reset --yes                     # clean up (deletes the loadtest buyers)
```

`checkout_race.py` registers ten `loadtestNN@demo.brewnook.dev` buyers, fills their carts, then
releases all ten checkouts at once with a thread barrier. The same race also runs in CI as
`backend/orders/test_checkout_concurrency.py` (10 threads, real database transactions).

## Results — 24 Dec 2026

Environment: Daphne + PostgreSQL 16 + Redis, catalog from `demo_reset`, local machine.

### Parallel checkout (10 buyers, stock 1)

| Outcome | Count |
|---------|-------|
| 201 order created | **1** |
| 409 not enough stock | **9** |
| 5xx | **0** |
| Stock after | **0** |

Checkout latency: median 173 ms, **p95 184 ms**, max 184 ms. **Result: PASS.**

### Browsing (50 users, 9 minutes, run at the same time)

| Endpoint | Requests | Failures | Median | p95 |
|----------|----------|----------|--------|-----|
| Product list with ordering | 4,381 | 0 | 43 ms | — |
| Product detail | 4,455 | 0 | 26 ms | — |
| Search | 2,153 | 0 | 33 ms | — |
| Category filter | 2,181 | 0 | 31 ms | — |
| **All requests** | **13,270** | **0** | **32 ms** | **110 ms** |

≈ 25 requests/s, max 601 ms, no errors.

### Why it is safe

`orders/checkout.py` locks the cart and the product rows (`SELECT ... FOR UPDATE`, in id order to
avoid deadlocks) inside one transaction. The second buyer waits, then sees stock 0 and gets 409.
Removing the lock makes the CI test fail (stock would go below zero), so the test really guards
the race.

## Findings

- **No race bug** found in checkout.
- **Login/register rate limits slow down test setup:** preparing 10 buyers from one IP took
  3.5 minutes (7 waits on HTTP 429). Real customers are not affected unless many share one IP
  (school network, or Render if `DRF_NUM_PROXIES` is wrong) — already filed as the login
  throttling bug in bug bash #2.
- The deployed app on Render free tier was not used for the 9-minute run so the shared demo
  data is not disturbed; run the same commands against it if a staging check is required.
