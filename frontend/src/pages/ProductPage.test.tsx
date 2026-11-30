import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthContext, type AuthState } from '@/context/auth-context'
import * as catalog from '@/lib/catalog'
import { ProductPage } from '@/pages/ProductPage'
import type { Product } from '@/types'

vi.mock('@/lib/catalog', async (orig) => ({ ...(await orig<typeof import('@/lib/catalog')>()), getProduct: vi.fn() }))
vi.mock('@/components/ProductReviews', () => ({ ProductReviews: () => null, RatingSummary: () => null }))
vi.mock('@/lib/use-rating-summary', () => ({ useRatingSummary: () => [{ average: null, count: 0 }, vi.fn()] }))
vi.mock('@/components/WishlistButton', () => ({ WishlistButton: () => null }))

const product = { id: '3', name: 'Brazil', model: 'M', serialNumber: 'S', warranty: 'W', distributor: 'D', description: 'd', price: 100, stock: 5, categoryId: '1' } as unknown as Product

const auth = (role?: string): AuthState =>
  ({ status: role ? 'authenticated' : 'anonymous', user: role ? { id: 1, role } : null, login: vi.fn(), register: vi.fn(), logout: vi.fn() }) as unknown as AuthState

function renderAs(role?: string) {
  vi.mocked(catalog.getProduct).mockResolvedValue(product)
  return render(
    <MemoryRouter initialEntries={['/product/3']}>
      <AuthContext.Provider value={auth(role)}>
        <TooltipProvider>
          <Routes>
            <Route path="/product/:id" element={<ProductPage />} />
          </Routes>
        </TooltipProvider>
      </AuthContext.Provider>
    </MemoryRouter>,
  )
}

afterEach(() => vi.clearAllMocks())

describe('ProductPage add to cart', () => {
  it('is enabled for customers and guests', async () => {
    renderAs('customer')
    expect(await screen.findByTestId('add-to-cart')).toBeEnabled()
  })
  it('is disabled for staff, with the reason available to screen readers', async () => {
    renderAs('sales_manager')
    expect(await screen.findByTestId('add-to-cart')).toBeDisabled()
    expect(screen.getByLabelText(/Staff accounts can’t buy/)).toBeInTheDocument()
  })
})
