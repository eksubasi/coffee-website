# Betül Eken – Frontend (M3)

## Modules I own
- Frontend app shell: routing, layout, navbar, auth guards (`frontend/src/App.tsx`, `components/layout`)
- Catalog UI: home, product list/detail, price display with discounts (`PriceTag`, `lib/catalog.ts`)
- Cart (Zustand store + debounced server sync), checkout, orders, order detail, invoice print view
- Wishlist (store, server sync, button, page)
- Refund request flow (dialog, status chips, deadline note)
- Frontend tests: Vitest unit/component tests and Playwright e2e against the real backend

## Key design decisions (and rejected alternatives)
- **shadcn/ui + Tailwind** instead of hand-written components: consistent, accessible (Radix) primitives. Rejected: custom CSS per page (inconsistent, slower).
- **Zustand** for cart/wishlist/auth state instead of Redux: much less boilerplate for this size of app.
- **Cart is local first, synced to the server with a 300 ms debounce**: UI stays instant, guests can shop. Rejected: server-only cart (slow, needs login).
- **Server is the source of truth for prices.** The UI only formats `price`, `discounted_price`, `original_price`; it never calculates discounts itself. Refunds use the discounted unit price from the API.
- **Refund UI is driven by `refundable_quantity` from the API**, so the button disappears when nothing is left to refund. Rejected: computing it in the client.
- **Bundled Inter font** (`@fontsource-variable/inter`) instead of Google Fonts CDN: no external request, works offline in the demo.
- **Playwright e2e with one browser context per role**: the refresh token rotates on each use, so saved logins would be single-use otherwise.

## How the code works (short)
1. A page calls a function in `lib/*` (e.g. `requestRefund`), which calls the REST API with the JWT access token; the refresh cookie renews it.
2. Responses are mapped to frontend types in `lib` (`pricesOf()`, cart-sync mapping), then stored in Zustand or local component state.
3. Components render from that state; role guards send staff away from customer pages.

## How it is tested
- `npm test`: Vitest + Testing Library (store logic, price/discount mapping, refund dialog gating, orders plural, address validation, wishlist).
- `npm run e2e`: Playwright against the real Django backend (customer purchase, refund round trip, manager pages, role access).
- `tsc`, ESLint and axe-core accessibility scans on key pages.

## Likely questions
- Why is the cart not only on the server? → Instant UI and guest shopping; sync keeps it consistent after login.
- What if stock changes? → `syncStock` clamps the cart quantity to current stock.
- Known gap: the wishlist API returns only the normal price, not the discounted one (backend change needed).
