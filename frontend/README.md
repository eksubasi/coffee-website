# Brewnook frontend

React 19 + TypeScript + Vite + Tailwind CSS v4 + shadcn/ui-style components + react-router + Zustand.
Tooling versions and the ESLint config match the team repo (`eksubasi/coffee-website`, `frontend/`); `npm run lint` must pass (CI, KAN-21).

## Run

```bash
npm install
cp .env.example .env
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
```

## Backend

The frontend talks to the team's Django API (`/api/health`, `/api/categories/`, `/api/products/`). There is no mock mode.
In dev, Vite proxies `/api/*` to `VITE_DEV_PROXY_TARGET` (default `http://localhost:8000`).
Run the backend locally: `DATABASE_URL=sqlite:///db.sqlite3`, `python manage.py migrate`, `python manage.py seed_catalog`, `python manage.py runserver`.

## Design system (KAN-30)

Theme tokens are in `src/styles/theme.css`; shared components (ProductCard, ProductGrid, PriceTag, StockBadge,
EmptyState, skeletons, toasts) are in `src/components/common/`. See [STYLE_GUIDE.md](STYLE_GUIDE.md), or open
`/styleguide` while running `npm run dev`.

## What is implemented (Sprint 1, M3)

- **KAN-19** scaffold, router, layout shell (navbar with cart badge, footer with API health indicator), fetch-based API client.
- **KAN-26** home with category tiles, `/category/:id` product grid with stock badge, loading/empty/error states, responsive grid.
- **KAN-27** `/product/:id` with model, serial number, warranty, distributor, stock count, quantity selector; Add to cart is disabled (with tooltip) when stock is 0 and quantity is capped at stock.
- **KAN-29** guest cart in `localStorage` (Zustand `persist`), cart page with quantity +/- (capped at stock), remove, subtotal and navbar badge. Stock is re-checked when the cart page opens.

## Structure

```
src/
  components/   layout/, ui/ (shadcn-style primitives), shared pieces
  lib/          api client, catalog data access, helpers
  pages/        Home, Category, Product, Cart, NotFound
  store/        cart store
```

## Accounts, checkout and orders (Sprint 2)

- **Auth** (`src/context`, `src/lib/auth.ts`, `src/lib/api.ts`): the access token is kept in memory; the refresh token is the backend's httpOnly cookie, so requests use `credentials: 'include'`. The session is restored on page load via `/api/auth/refresh`. `ProtectedRoute` (logged in) and `RoleRoute` (role check) guard routes.
- **Cart**: guests use the localStorage cart. After login the guest cart is sent to `POST /api/cart/merge`; while a customer is logged in, cart changes are saved with `PUT /api/cart`.
- **Checkout** (`/checkout`): card is validated in the browser, paid via `POST /api/payments/mock`, then `POST /api/checkout`. Card number and CVV are never stored.
- **Invoice**: the backend has no invoice/PDF endpoint yet, so the invoice is rendered from the order and "Download PDF" opens the print dialog ("Save as PDF"). The invoice number (`BN-<year>-<order id>`) is derived from the order.
- **Orders** (`/orders`, `/orders/:id`): fetched fresh on open, so status changes made by the product manager show up on refresh.

## End-to-end tests (KAN-115)

Playwright drives the real frontend against a real backend with the demo data (`python manage.py demo_reset`; the backend needs PostgreSQL because of the product search).

```
cd frontend
npx playwright install chromium      # once
npm run e2e                          # backend on :8000 and frontend on :5173 must be running
```

- `E2E_BASE_URL` / `E2E_API_URL` point the tests at another frontend / backend (for example staging).
- `E2E_CHROME` uses an installed Chrome instead of Playwright's own browser.
- Specs: `e2e/customer.spec.ts` (browse, cart, card payment, invoice, order history, cancel, delivered order and review form), `e2e/manager.spec.ts` (role access for product and sales managers), `e2e/refunds-discounts.spec.ts` (sales manager discount shows in the shop; refund request, approval and result), `e2e/sales-dashboard.spec.ts` (campaign form, refund queue) and `e2e/customer-account.spec.ts` (profile address at checkout).
- The tests log in once per role in `e2e/global-setup.ts` because login is throttled to 5 per minute. Wait a minute before running them again, or they will get a 429.
- They create orders and use stock, so run them against demo data and not against real data. `python manage.py demo_reset` gives a fresh start.
