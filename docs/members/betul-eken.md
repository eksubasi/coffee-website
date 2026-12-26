# Betül Eken – Frontend (M3)

## Modules I own
- Frontend app shell: routing, layout, navbar, auth guards (`frontend/src/App.tsx`, `components/layout`)
- Catalog UI: home, product list/detail, price display with discounts (`PriceTag`, `lib/catalog.ts`)
- Cart (Zustand store + debounced server sync), checkout, orders, order detail, invoice print view
- Wishlist (store, server sync, button, page)
- Customer side of refunds (request dialog, status chips, deadline note). The sales manager's queue and dashboard are Yeşim's; I tested them and fixed their keyboard and screen reader problems.
- Frontend tests: Vitest unit/component tests and Playwright e2e against the real backend

## Key design decisions (and rejected alternatives)
- **shadcn/ui + Tailwind** instead of hand-written components: consistent, accessible (Radix) primitives. Rejected: custom CSS per page (inconsistent, slower).
- **Zustand** for cart/wishlist/auth state instead of Redux: much less boilerplate for this size of app.
- **Cart is local first, synced to the server with a 300 ms debounce**: UI stays instant, guests can shop. Rejected: server-only cart (slow, needs login).
- **An out-of-date answer never overwrites the cart (KAN-133).** If the customer changes the cart while a save is on its way, the answer to that save is ignored and the newer change is saved by its own request. Rejected: blocking the button during a save (feels slow).
- **Radix tabs instead of buttons with `role="tab"` (KAN-137)**: arrow keys, Home and End work without our own keyboard code.
- **Server is the source of truth for prices.** The UI only formats `price`, `discounted_price`, `original_price`; it never calculates discounts itself. Refunds use the discounted unit price from the API.
- **Refund UI is driven by `refundable_quantity` from the API**, so the button disappears when nothing is left to refund. Rejected: computing it in the client.
- **Bundled Inter font** (`@fontsource-variable/inter`) instead of Google Fonts CDN: no external request, works offline in the demo.
- **Playwright e2e with one browser context per role**: the refresh token rotates on each use, so saved logins would be single-use otherwise.

## How the code works (short)
1. A page calls a function in `lib/*` (e.g. `requestRefund`), which calls the REST API with the JWT access token; the refresh cookie renews it.
2. Responses are mapped to frontend types in `lib` (`pricesOf()`, cart-sync mapping), then stored in Zustand or local component state.
3. Components render from that state; role guards send staff away from customer pages.

## How it is tested
- `npm test`: Vitest + Testing Library. Covers cart rules and cart sync, price and discount mapping, refund dialog and queue, sales dashboard panels, profile page, address validation, wishlist.
- `npm run e2e`: Playwright against the real Django backend: purchase, refund approved on screen (stock comes back), discount campaign, profile address at checkout, role access.
- `e2e/accessibility.spec.ts`: axe-core checks every main page for WCAG 2.1 A/AA problems.
- `tsc` and ESLint.

## Likely questions
- Why is the cart not only on the server? → Instant UI and guest shopping; sync keeps it consistent after login.
- What if stock changes? → `syncStock` clamps the cart quantity to current stock.
- How did you find the lost cart item (KAN-133)? → Clicked twice with a 500 ms network delay. The unit test for it fails without the fix.
- Known gaps: the wishlist API returns only the normal price, not the discounted one (KAN-135); the manager's refund note does not reach the customer yet (KAN-134). Both need a backend change.
