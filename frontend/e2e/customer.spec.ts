import { expect, test } from './fixtures'
import { ADDRESS, addToCart, apiAs, TEST_CARD } from './helpers'

test.describe('guest', () => {
  test('can browse a category, open a product and search', async ({ page }) => {
    await page.goto('/')
    await page.getByTestId('category-tile').first().click()
    await expect(page.getByTestId('product-card').first()).toBeVisible()
    await page.getByTestId('product-card').first().click()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByTestId('product-details')).toContainText('Serial number')

    await page.goto('/search?q=coffee')
    await expect(page.getByTestId('product-card').first()).toBeVisible()
  })

  test('is sent to the login page when opening checkout or order history', async ({ page }) => {
    await page.goto('/checkout')
    await expect(page).toHaveURL(/\/login/)
    await page.goto('/orders')
    await expect(page).toHaveURL(/\/login/)
  })

  test('cannot open the manager area', async ({ page }) => {
    await page.goto('/manage')
    await expect(page).toHaveURL(/\/login/)
  })
})

test.describe('customer', () => {
  test('adds to cart, pays with the test card, sees the invoice and finds the order in history', async ({ as }) => {
    const page = await as('customer')
    await page.goto('/product/1')
    await expect(page.getByTestId('user-name')).toBeVisible() // wait until the session (and the server cart) has loaded
    await addToCart(page)
    await expect(page.getByText('Added 1 to your cart.')).toBeVisible()

    await page.getByRole('link', { name: /^Cart/ }).click()
    await expect(page.getByTestId('cart-item')).toHaveCount(1)
    await page.getByTestId('checkout-button').click()
    await expect(page).toHaveURL(/\/checkout$/)

    await page.getByLabel('Address').fill(ADDRESS)
    await page.getByLabel('Card number').fill(TEST_CARD.number)
    await page.getByLabel('Expiry (MM/YY)').fill(TEST_CARD.expiry)
    await page.getByLabel('CVV').fill(TEST_CARD.cvv)
    await page.getByLabel('Name on card').fill(TEST_CARD.holder)
    await page.getByTestId('place-order').click()

    await expect(page).toHaveURL(/\/checkout\/success\/\d+/)
    await expect(page.getByTestId('order-success')).toBeVisible()
    await expect(page.getByTestId('invoice')).toBeVisible()
    await expect(page.getByTestId('invoice-number')).not.toBeEmpty()

    await page.goto('/orders')
    await expect(page.getByTestId('order-row').first()).toContainText('Processing')
  })

  test('checkout shows card errors and stays on the payment page', async ({ as }) => {
    const page = await as('customer')
    await page.goto('/product/2')
    await expect(page.getByTestId('user-name')).toBeVisible()
    await addToCart(page)
    await page.getByRole('link', { name: /^Cart/ }).click()
    await page.getByTestId('checkout-button').click()
    await page.getByLabel('Address').fill(ADDRESS)
    await page.getByLabel('Card number').fill('1234 5678 9012 3456') // fails the Luhn check
    await page.getByLabel('Expiry (MM/YY)').fill('01/20') // in the past
    await page.getByLabel('CVV').fill('12')
    await page.getByLabel('Name on card').fill('X')
    await page.getByTestId('place-order').click()
    await expect(page).toHaveURL(/\/checkout$/)
    await expect(page.getByText(/card number/i).first()).toBeVisible()
    await expect(page.locator('[aria-invalid="true"]').first()).toBeVisible()
  })

  test('can cancel an order that is still processing', async ({ as }) => {
    const page = await as('customer')
    const { api } = await apiAs('customer')
    await api.put('/api/cart', { data: { items: [{ product: 3, quantity: 1 }] } })
    const pay = await api.post('/api/payments/mock', { data: { card_number: '4242424242424242', expiry: '12/30', cvv: '123', holder: 'Test Customer' } })
    const order = await (await api.post('/api/checkout', { data: { payment_token: (await pay.json()).payment_token, address: ADDRESS } })).json()

    await page.goto(`/orders/${order.id}`)
    await page.getByTestId('cancel-order').click()
    await page.getByTestId('confirm-dialog').getByRole('button', { name: /cancel order|yes/i }).click()
    await expect(page.getByTestId('order-status')).toContainText('Cancelled')
    await api.dispose()
  })

  test('staff-only pages are closed to customers', async ({ as }) => {
    const page = await as('customer')
    await page.goto('/manage')
    await expect(page).not.toHaveURL(/\/manage$/)
  })
})

test.describe('customer after delivery', () => {
  test('once a manager marks the order delivered the customer sees it and can review the product', async ({ as }) => {
    const page = await as('customer')
    const customer = await apiAs('customer')
    const manager = await apiAs('product')
    await customer.api.put('/api/cart', { data: { items: [{ product: 6, quantity: 1 }] } })
    const pay = await customer.api.post('/api/payments/mock', { data: { card_number: '4242424242424242', expiry: '12/30', cvv: '123', holder: 'Test Customer' } })
    const order = await (await customer.api.post('/api/checkout', { data: { payment_token: (await pay.json()).payment_token, address: ADDRESS } })).json()
    for (const status of ['in-transit', 'delivered']) {
      const res = await manager.api.patch(`/api/orders/${order.id}/status`, { data: { status } })
      expect(res.ok()).toBeTruthy()
    }

    await page.goto(`/orders/${order.id}`)
    await expect(page.getByTestId('order-status')).toContainText('Delivered')

    await page.goto('/product/6')
    await expect(page.getByTestId('reviews')).toBeVisible()
    await expect(page.getByTestId('not-delivered-note')).toHaveCount(0)
    await expect(page.getByTestId('rate-5')).toBeVisible()
    await customer.api.dispose()
    await manager.api.dispose()
  })
})
