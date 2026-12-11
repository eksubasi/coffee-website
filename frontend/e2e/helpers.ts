import { request, type APIRequestContext, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

export const API_URL = process.env.E2E_API_URL ?? 'http://localhost:8000'
export const PASSWORD = 'brewnook-demo'

export type Role = 'customer' | 'sales' | 'product' | 'support'
export const EMAIL: Record<Role, string> = {
  customer: 'customer@brewnook.dev',
  sales: 'sales@brewnook.dev',
  product: 'product@brewnook.dev',
  support: 'support@brewnook.dev',
}

/** Saved browser login for a role (created once in global-setup so we do not hit the login throttle). */
export const authFile = (role: Role) => `e2e/.auth/${role}.json`

export const TEST_CARD = { number: '4242 4242 4242 4242', expiry: '12/30', cvv: '123', holder: 'Test Customer' }
export const ADDRESS = 'Orta Mah. Universite Cad. 27, Tuzla Istanbul'

export const tokenFile = (role: Role) => `e2e/.auth/${role}.token`

/**
 * Calls the API as a demo user, for setting up data. Uses the access token saved by global-setup,
 * so it does not log in again (logins are throttled to 5 per minute per address).
 */
export async function apiAs(role: Role): Promise<{ api: APIRequestContext }> {
  const token = readFileSync(tokenFile(role), 'utf8').trim()
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${token}` } })
  return { api }
}

/**
 * Clicks "Add to cart" on the open product page and waits until the cart reached the server.
 * The app saves the cart 300 ms after the last change; a script is faster than that, a person is not.
 */
export async function addToCart(page: Page) {
  const saved = page.waitForResponse((r) => r.url().includes('/api/cart') && r.request().method() === 'PUT')
  await page.getByTestId('add-to-cart').click()
  await saved
}
