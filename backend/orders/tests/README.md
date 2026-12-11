# tests

pytest tests for the `orders` app. Shared fixtures (customer, products,
an order with two items, role-authenticated clients) are in `conftest.py`.

`test_refund_stock_and_price.py` (KAN-91) covers partial approvals, sold-out
products and a discount -> checkout -> price change -> refund -> revenue
report flow.
