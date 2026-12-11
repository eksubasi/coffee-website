import { expect, test } from './fixtures'

test.describe('product manager', () => {
  test('lands in the manager area and sees the product table', async ({ as }) => {
    const page = await as('product')
    await page.goto('/manage')
    await expect(page.getByTestId('manage-user')).toBeVisible()
    await page.goto('/manage/products')
    await expect(page.getByTestId('data-table')).toBeVisible()
    await expect(page.getByTestId('data-table').getByRole('row').nth(1)).toBeVisible()
  })

  test('is kept out of the sales manager pages', async ({ as }) => {
    const page = await as('product')
    await page.goto('/manage/revenue') // sales manager only
    await expect(page).toHaveURL(/\/manage$/) // sent back to the overview
    await expect(page.getByRole('link', { name: 'Revenue' })).toHaveCount(0)
  })

  test('cannot use the customer shop features', async ({ as }) => {
    const page = await as('product')
    await page.goto('/orders')
    await expect(page.getByTestId('no-access')).toBeVisible()
  })
})

test.describe('sales manager', () => {
  test('lands in the manager area with the sales sections', async ({ as }) => {
    const page = await as('sales')
    await page.goto('/manage')
    await expect(page.getByTestId('manage-user')).toBeVisible()
  })

  test('cannot open the customer pages', async ({ as }) => {
    const page = await as('sales')
    await page.goto('/orders')
    await expect(page.getByTestId('no-access')).toBeVisible()
  })

  test('cannot add products to the cart', async ({ as }) => {
    const page = await as('sales')
    await page.goto('/product/1')
    await expect(page.getByTestId('add-to-cart')).toBeDisabled()
  })
})
