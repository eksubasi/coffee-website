# tests

pytest tests for the `catalog` app: models, public API, product-manager
endpoints, seed data, and sales-manager pricing and discounts
(`test_discounts.py` for KAN-76, `test_discount_campaigns.py` for the KAN-91
edge cases: rounding, start/end instants, expiry).

`test_search_performance.py` (KAN-100): full-text search ranking, indexes and
query counts of the product and order list endpoints.
