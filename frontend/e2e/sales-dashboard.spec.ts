import { expect, test } from './fixtures'
import { ADDRESS, apiAs } from './helpers'

const CARD = { card_number: '4242424242424242', expiry: '12/30', cvv: '123', holder: 'Test Customer' }

test.describe('sales dashboard (Req 11)', () => {
  test('a campaign created in the form lowers the shop price; stopping it brings the price back', async ({ page, as }) => {
    const sales = await as('sales')
    await sales.goto('/manage/sales?tab=discounts')
    const form = sales.getByRole('form', { name: 'New discount campaign' })
    await form.getByLabel('Filter products to discount').fill('Brazil')
    await form.getByRole('checkbox').first().check()
    await form.getByLabel('Discount %').fill('30')
    await form.getByRole('button', { name: 'Create campaign' }).click()

    const campaign = sales.getByTestId('discount-campaign').filter({ hasText: '30% off' }).first()
    await expect(campaign).toContainText('Running')
    try {
      await page.goto('/search?q=Brazil')
      await expect(page.getByTestId('product-card').first()).toContainText('−30%')
    } finally {
      await campaign.getByRole('button', { name: 'Stop' }).click()
      await sales.getByRole('alertdialog').getByRole('button', { name: 'Stop campaign' }).click()
      await expect(campaign.getByRole('button', { name: 'Stop' })).toHaveCount(0)
    }
    await page.reload()
    await expect(page.getByTestId('product-card').first()).not.toContainText('−30%')
  })
})

test.describe('refund queue (Req 16)', () => {
  test('the sales manager approves a refund on screen: the customer sees it and the stock is back', async ({ as }) => {
    const customer = await apiAs('customer')
    const product = await apiAs('product')
    const reason = `Too bitter ${Date.now()}`
    const stock = async () => Number((await (await customer.api.get('/api/products/2')).json()).quantity_in_stock)

    await customer.api.put('/api/cart', { data: { items: [{ product: 2, quantity: 1 }] } })
    const pay = await customer.api.post('/api/payments/mock', { data: CARD })
    const order = await (await customer.api.post('/api/checkout', { data: { payment_token: (await pay.json()).payment_token, address: ADDRESS } })).json()
    for (const status of ['in-transit', 'delivered']) {
      expect((await product.api.patch(`/api/orders/${order.id}/status`, { data: { status } })).ok()).toBeTruthy()
    }
    expect((await customer.api.post(`/api/orders/${order.id}/items/${order.items[0].id}/refund`, { data: { quantity: 1, reason } })).ok()).toBeTruthy()
    const before = await stock()

    const sales = await as('sales')
    await sales.goto('/manage/refunds')
    const request = sales.getByTestId('refund-request').filter({ hasText: reason })
    // Only once the product is back in the store.
    await expect(request.getByRole('button', { name: 'Approve refund' })).toBeDisabled()
    await request.getByRole('checkbox', { name: 'The product has been received back' }).check()
    await request.getByRole('button', { name: 'Approve refund' }).click()
    await expect(request).toHaveCount(0)
    await sales.getByRole('tab', { name: 'Approved' }).click()
    await expect(request).toContainText('card •••• 4242')

    expect(await stock()).toBe(before + 1)
    const page = await as('customer')
    await page.goto(`/orders/${order.id}`)
    await expect(page.getByTestId('refund-status')).toContainText('Refunded')

    await customer.api.dispose()
    await product.api.dispose()
  })

  test('the product manager cannot open it', async ({ as }) => {
    const page = await as('product')
    await page.goto('/manage/refunds')
    await expect(page).toHaveURL(/\/manage$/)
  })
})
