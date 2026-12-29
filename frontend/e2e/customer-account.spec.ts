import { expect, test } from './fixtures'
import { apiAs } from './helpers'

test('a new home address on the profile page is filled in at checkout (Req 14)', async ({ as }) => {
  const { api } = await apiAs('customer')
  const original = (await (await api.get('/api/auth/me')).json()).home_address
  const address = 'Test Mah. Deneme Sok. 5, Kadikoy Istanbul'
  try {
    await api.put('/api/cart', { data: { items: [{ product: 6, quantity: 1 }] } })
    const page = await as('customer')
    await page.goto('/profile')
    await page.getByRole('button', { name: 'Edit' }).click()
    await page.getByLabel('Address', { exact: true }).fill(address)
    await page.getByRole('button', { name: 'Save address' }).click()
    await expect(page.getByTestId('profile-address')).toHaveText(address)
    await page.goto('/checkout')
    await expect(page.getByLabel(/address/i)).toHaveValue(address)
  } finally {
    await api.patch('/api/auth/me', { data: { home_address: original } })
    await api.put('/api/cart', { data: { items: [] } })
    await api.dispose()
  }
})
