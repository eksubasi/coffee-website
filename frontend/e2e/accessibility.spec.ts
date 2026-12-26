import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures'
import type { Role } from './helpers'

/** axe-core finds problems such as low contrast or missing labels (WCAG 2.1, levels A and AA). */
async function violations(page: Page, path: string): Promise<string[]> {
  await page.goto(path)
  await page.waitForLoadState('networkidle')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.map((v) => `${path}: ${v.id} on ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
}

const PAGES: Record<Role, string[]> = {
  customer: ['/profile', '/orders', '/wishlist', '/product/1'],
  sales: ['/manage', '/manage/sales', '/manage/sales?tab=discounts', '/manage/sales?tab=invoices', '/manage/revenue', '/manage/refunds'],
  product: ['/manage/products', '/manage/categories', '/manage/deliveries', '/manage/comments'],
  support: ['/manage/support'],
}

test.describe('accessibility (KAN-136)', () => {
  test('guest pages have no violations', async ({ page }) => {
    test.setTimeout(60_000)
    const found: string[] = []
    for (const path of ['/', '/search?q=coffee', '/cart', '/login', '/register', '/no-such-page']) found.push(...(await violations(page, path)))
    expect(found).toEqual([])
  })

  for (const role of Object.keys(PAGES) as Role[]) {
    test(`${role} pages have no violations`, async ({ as }) => {
      test.setTimeout(60_000)
      const page = await as(role)
      const found: string[] = []
      for (const path of PAGES[role]) found.push(...(await violations(page, path)))
      expect(found).toEqual([])
    })
  }
})
