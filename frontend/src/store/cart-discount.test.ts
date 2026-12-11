import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '@/lib/api'
import { loadServerCart } from '@/lib/cart-sync'
import { useCart } from '@/store/cart'
import type { Product } from '@/types'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: vi.fn() }))

const product = { id: '1', name: 'Beans', price: 400, originalPrice: 500, stock: 5 } as Product

beforeEach(() => useCart.setState({ items: [] }))

describe('cart and discounts', () => {
  it('keeps the discounted price and the original price of an added product', () => {
    useCart.getState().add(product, 2)
    expect(useCart.getState().items[0]).toMatchObject({ price: 400, originalPrice: 500, quantity: 2 })
  })

  it('totals with the discounted price', () => {
    useCart.getState().add(product, 2)
    const total = useCart.getState().items.reduce((sum, i) => sum + i.price * i.quantity, 0)
    expect(total).toBe(800)
  })

  it('updates the price when fresh product data says the discount ended', () => {
    useCart.getState().add(product, 1)
    useCart.getState().syncStock('1', 5, { price: 500 })
    expect(useCart.getState().items[0].price).toBe(500)
    expect(useCart.getState().items[0].originalPrice).toBeUndefined()
  })

  it('shows the server cart with the original price as strike-through', async () => {
    vi.mocked(api.api).mockResolvedValue({
      items: [
        { product: 1, product_name: 'Beans', unit_price: '400.00', original_price: '500.00', quantity: 1, stock: 5, image: null },
        { product: 2, product_name: 'Mug', unit_price: '90.00', original_price: '90.00', quantity: 1, stock: 5, image: null },
      ],
    })
    await loadServerCart()
    const [beans, mug] = useCart.getState().items
    expect(beans).toMatchObject({ price: 400, originalPrice: 500 })
    expect(mug.originalPrice).toBeUndefined()
  })
})
