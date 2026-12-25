import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { PriceTag } from '@/components/common/PriceTag'
import { ProductCard } from '@/components/common/ProductCard'
import { StockBadge } from '@/components/common/StockBadge'
import { AuthContext, type AuthState } from '@/context/auth-context'
import type { Product } from '@/types'

const anonymous: AuthState = { status: 'anonymous', user: null, login: vi.fn(), register: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }

const product: Product = {
  id: '7',
  categoryId: '1',
  categoryName: 'Coffee Beans',
  name: 'Kenya AA Whole Bean Coffee',
  model: 'DB-KEN-250',
  serialNumber: 'LOT-1',
  description: 'Bright and juicy.',
  stock: 14,
  price: 590,
  warranty: 'No warranty',
  distributor: 'Duskberry Roasters',
  averageRating: null,
  ratingCount: 0,
}

describe('StockBadge (KAN-30)', () => {
  it('shows the quantity when there is plenty', () => {
    render(<StockBadge stock={14} />)
    expect(screen.getByTestId('stock-badge')).toHaveTextContent('In stock: 14')
    expect(screen.getByTestId('stock-badge')).toHaveAttribute('data-state', 'in')
  })

  it('warns when only a few are left', () => {
    render(<StockBadge stock={3} />)
    expect(screen.getByTestId('stock-badge')).toHaveTextContent('Only 3 left')
    expect(screen.getByTestId('stock-badge')).toHaveAttribute('data-state', 'low')
  })

  it('says out of stock at zero', () => {
    render(<StockBadge stock={0} />)
    expect(screen.getByTestId('stock-badge')).toHaveTextContent('Out of stock')
    expect(screen.getByTestId('stock-badge')).toHaveAttribute('data-state', 'out')
  })
})

describe('PriceTag (KAN-30)', () => {
  it('shows the old price struck through and the percentage during a discount', () => {
    render(<PriceTag price={442.5} originalPrice={590} />)
    const tag = screen.getByTestId('price-tag')
    expect(tag).toHaveTextContent('442,50')
    expect(tag.querySelector('s')).toHaveTextContent('590,00')
    expect(tag).toHaveTextContent('−25%')
  })

  it('shows only the price when the "original" is not higher', () => {
    render(<PriceTag price={590} originalPrice={590} />)
    const tag = screen.getByTestId('price-tag')
    expect(tag.querySelector('s')).toBeNull()
    expect(tag).not.toHaveTextContent('%')
  })
})

describe('ProductCard (KAN-30)', () => {
  const renderCard = (p: Product) =>
    render(
      <MemoryRouter>
        <AuthContext.Provider value={anonymous}>
          <ProductCard product={p} />
        </AuthContext.Provider>
      </MemoryRouter>,
    )

  it('links to the product page and shows name, category, price and stock badge', () => {
    renderCard(product)
    const card = screen.getByTestId('product-card')
    expect(card).toHaveAttribute('href', '/product/7')
    expect(screen.getByRole('heading', { name: product.name })).toBeInTheDocument()
    expect(card).toHaveTextContent('Coffee Beans')
    expect(card).toHaveTextContent('590,00')
    expect(screen.getByTestId('stock-badge')).toHaveTextContent('In stock: 14')
  })

  it('keeps sold-out products visible with an out-of-stock badge', () => {
    renderCard({ ...product, stock: 0 })
    expect(screen.getByTestId('product-card')).toBeInTheDocument()
    expect(screen.getByTestId('stock-badge')).toHaveAttribute('data-state', 'out')
  })
})
