import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WishlistPage } from '@/pages/WishlistPage'
import * as api from '@/lib/wishlist'
import { useWishlist } from '@/store/wishlist'

vi.mock('@/lib/wishlist', () => ({ getWishlist: vi.fn(), addToWishlist: vi.fn(), removeFromWishlist: vi.fn().mockResolvedValue(undefined) }))

const item = (id: number, inStock = true) => ({ createdAt: '', product: { id, name: `Coffee ${id}`, model: '', price: 100 * id, inStock } })

const renderPage = () =>
  render(
    <MemoryRouter>
      <WishlistPage />
    </MemoryRouter>,
  )

afterEach(() => {
  vi.clearAllMocks()
  useWishlist.getState().clear()
})

describe('WishlistPage', () => {
  it('lists the saved products with price and stock', async () => {
    vi.mocked(api.getWishlist).mockResolvedValue([item(1), item(2, false)])
    renderPage()
    expect(await screen.findAllByTestId('wishlist-item')).toHaveLength(2)
    expect(screen.getByTestId('wishlist-count')).toHaveTextContent('2 products')
    expect(screen.getByText('Out of stock')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Coffee 1' })[0]).toHaveAttribute('href', '/product/1')
  })

  it('says "1 product" for a single item', async () => {
    vi.mocked(api.getWishlist).mockResolvedValue([item(1)])
    renderPage()
    expect(await screen.findByTestId('wishlist-count')).toHaveTextContent('1 product')
  })

  it('shows a friendly empty state with a way back to the shop', async () => {
    vi.mocked(api.getWishlist).mockResolvedValue([])
    renderPage()
    expect(await screen.findByText('Your wishlist is empty')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Browse the shop' })).toHaveAttribute('href', '/')
  })

  it('removes a product from the page and from the server', async () => {
    useWishlist.setState({ ids: [1, 2] })
    vi.mocked(api.getWishlist).mockResolvedValue([item(1), item(2)])
    renderPage()
    await userEvent.click((await screen.findAllByTestId('wishlist-remove'))[0])
    await waitFor(() => expect(screen.getAllByTestId('wishlist-item')).toHaveLength(1))
    expect(api.removeFromWishlist).toHaveBeenCalledWith(1)
    expect(screen.queryByText('Coffee 1')).not.toBeInTheDocument()
  })

  it('shows an error with a retry when the list cannot be loaded', async () => {
    vi.mocked(api.getWishlist).mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce([item(1)])
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('wishlist-item')).toBeInTheDocument()
  })
})
