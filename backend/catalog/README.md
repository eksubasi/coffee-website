# catalog

Products, categories and discount campaigns.

- `models.py`: `Category`, `Product` (Req 9 fields, popularity, discounts),
  `Discount`.
- `views.py`: public read-only API (`/api/products/`, `/api/categories/`).
- `manage_views.py`: product-manager endpoints (products, categories, stock).
- `sales_views.py`: sales-manager pricing and discount campaigns.
- `popularity.py`: popularity score (KAN-89).

## Search (KAN-100)

`?search=` uses PostgreSQL full-text search. `Product.search_vector` is a
stored generated column (name weighted A, description weighted B, `english`
configuration) with a GIN index. Every word must match the name or the
description, as a word prefix or as a plain substring (the KAN-25 contract).
Without `?ordering=` results are ranked by `SearchRank`; `?ordering=price`
and `?ordering=popularity` still take precedence.
