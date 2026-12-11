import { expect, test } from './fixtures'
import { ADDRESS, apiAs } from './helpers'

const CARD = { card_number: '4242424242424242', expiry: '12/30', cvv: '123', holder: 'Test Customer' }
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

test.describe('discounts (sales manager -> storefront)', () => {
  test('a discount set by the sales manager shows struck-through prices in the shop and the cart', async ({ page, as }) => {
    const sales = await apiAs('sales')
    const created = await sales.api.post('/api/manage/discounts', { data: { product_ids: [5], rate: '0.25', ends_at: inDays(2) } })
    expect(created.ok()).toBeTruthy()
    const discountId = (await created.json()).id

    try {
      // Guests see it on the product page ...
      await page.goto('/product/5')
      const tag = page.getByTestId('price-tag').first()
      await expect(tag).toContainText('−25%')
      await expect(tag.locator('s')).toBeVisible()

      // ... and in the product list of its category.
      await page.getByRole('link', { name: 'Back to category' }).click()
      await expect(page.locator('[data-testid=product-card] s')).toHaveCount(1)

      // A customer pays the discounted price: the cart shows it too.
      const customer = await as('customer')
      await customer.goto('/product/5')
      await expect(customer.getByTestId('user-name')).toBeVisible()
      const saved = customer.waitForResponse((r) => r.url().includes('/api/cart') && r.request().method() === 'PUT')
      await customer.getByTestId('add-to-cart').click()
      await saved
      await customer.getByRole('link', { name: /^Cart/ }).click()
      await expect(customer.getByTestId('cart-item')).toContainText('−25%')
    } finally {
      await sales.api.delete(`/api/manage/discounts/${discountId}`)
      await sales.api.dispose()
    }
  })
})

test.describe('refund round trip (customer -> sales manager -> customer)', () => {
  test('customer requests a refund for a delivered order and sees it approved', async ({ as }) => {
    const customer = await apiAs('customer')
    const product = await apiAs('product')
    const sales = await apiAs('sales')

    await customer.api.put('/api/cart', { data: { items: [{ product: 2, quantity: 2 }] } })
    const pay = await customer.api.post('/api/payments/mock', { data: CARD })
    const order = await (await customer.api.post('/api/checkout', { data: { payment_token: (await pay.json()).payment_token, address: ADDRESS } })).json()
    expect(order.id).toBeTruthy()

    const page = await as('customer')
    await page.goto(`/orders/${order.id}`)
    // Not delivered yet: no refund button.
    await expect(page.getByTestId('order-item')).toBeVisible()
    await expect(page.getByTestId('request-refund')).toHaveCount(0)

    for (const status of ['in-transit', 'delivered']) {
      expect((await product.api.patch(`/api/orders/${order.id}/status`, { data: { status } })).ok()).toBeTruthy()
    }

    await page.reload()
    await expect(page.getByTestId('refund-deadline')).toContainText('Refunds can be requested until')
    await page.getByTestId('request-refund').click()
    await page.getByRole('button', { name: 'Decrease refund quantity' }).click() // 2 -> 1
    await page.getByLabel('Reason (optional)').fill('Changed my mind')
    await page.getByTestId('refund-submit').click()
    await expect(page.getByTestId('refund-status')).toContainText('Refund requested')

    // The sales manager sees it in the queue and approves it (the product came back).
    const queue = await (await sales.api.get('/api/manage/refunds?status=requested')).json()
    const requests = (Array.isArray(queue) ? queue : queue.results) as { id: number; order_id: number; reason: string }[]
    const mine = requests.find((r) => r.order_id === order.id)
    expect(mine?.reason).toBe('Changed my mind')
    const decision = await sales.api.patch(`/api/manage/refunds/${mine!.id}`, { data: { decision: 'approve', received: true } })
    expect(decision.ok()).toBeTruthy()

    await page.reload()
    await expect(page.getByTestId('refund-status')).toContainText('Refunded')
    // One piece is left that could still be sent back.
    await expect(page.getByTestId('request-refund')).toHaveCount(1)

    await customer.api.dispose()
    await product.api.dispose()
    await sales.api.dispose()
  })
})
