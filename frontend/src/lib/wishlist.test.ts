import { afterEach, describe, expect, it, vi } from 'vitest'

import { addToWishlist, getWishlist, normaliseWishlistItem, removeFromWishlist } from '@/lib/wishlist'

const raw = {
  product: { id: 3, name: 'Brazil Cerrado', model: 'BR-1', price: '1350.00', image: 'products/db-bra-1000.webp', in_stock: true },
  created_at: '2026-11-27T10:00:00Z',
}

function mockFetch(status: number, body?: unknown) {
  const fn = vi.fn().mockResolvedValue(new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => vi.unstubAllGlobals())

describe('wishlist API', () => {
  it('maps a wishlist item (price to number, image to a site path)', () => {
    expect(normaliseWishlistItem(raw)).toEqual({
      createdAt: '2026-11-27T10:00:00Z',
      product: { id: 3, name: 'Brazil Cerrado', model: 'BR-1', price: 1350, imageUrl: '/products/db-bra-1000.webp', inStock: true },
    })
  })

  it('keeps products without an image working', () => {
    expect(normaliseWishlistItem({ ...raw, product: { ...raw.product, image: null } }).product.imageUrl).toBeUndefined()
  })

  it('loads the list newest first as the API returns it', async () => {
    mockFetch(200, [raw, { ...raw, product: { ...raw.product, id: 5 } }])
    expect((await getWishlist()).map((i) => i.product.id)).toEqual([3, 5])
  })

  it('adds with POST and the product id', async () => {
    const fetchMock = mockFetch(201, raw)
    await addToWishlist(3)
    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ product_id: 3 }))
  })

  it('removes with DELETE on the product id', async () => {
    const fetchMock = mockFetch(204)
    await removeFromWishlist(3)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/wishlist/3')
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('DELETE')
  })
})
