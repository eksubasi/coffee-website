import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { loadServerCart, mergeGuestCartIntoServer, pushCartToServer } from '@/lib/cart-sync'
import { useCart, type CartItem } from '@/store/cart'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: vi.fn() }))

const item = (quantity: number, over: Partial<CartItem> = {}): CartItem => ({ productId: '6', name: 'Kettle', price: 780, stock: 10, quantity, ...over })
const serverCart = (quantity: number, over = {}) => ({
  items: [{ product: 6, product_name: 'Kettle', unit_price: '780.00', original_price: '780.00', quantity, stock: 10, image: null, ...over }],
})

beforeEach(() => {
  vi.mocked(api).mockReset()
  useCart.setState({ items: [] })
})

describe('cart sync with the server', () => {
  it('keeps a change made while the previous one was still being saved (KAN-133)', async () => {
    let answer!: (cart: unknown) => void
    vi.mocked(api).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    useCart.setState({ items: [item(1)] })

    const saving = pushCartToServer(useCart.getState().items)
    useCart.setState({ items: [item(2)] }) // the customer clicks "Add to cart" again
    answer(serverCart(1)) // ... and only now the answer to the first change arrives
    await saving

    expect(useCart.getState().items[0].quantity).toBe(2)
  })

  it('shows the server version when nothing changed meanwhile (e.g. less stock left)', async () => {
    vi.mocked(api).mockResolvedValue(serverCart(3, { stock: 3 }))
    useCart.setState({ items: [item(5)] })
    await pushCartToServer(useCart.getState().items)
    expect(useCart.getState().items[0]).toMatchObject({ quantity: 3, stock: 3 })
  })

  it('sends product ids and quantities only, never prices', async () => {
    vi.mocked(api).mockResolvedValue(serverCart(2))
    await pushCartToServer([item(2)])
    expect(api).toHaveBeenCalledWith('/api/cart', { method: 'PUT', json: { items: [{ product: 6, quantity: 2 }] } })
  })

  it('merges the guest cart on login and shows the merged cart (Req 4)', async () => {
    vi.mocked(api).mockResolvedValue(serverCart(4))
    useCart.setState({ items: [item(1)] })
    await mergeGuestCartIntoServer()
    expect(api).toHaveBeenCalledWith('/api/cart/merge', { method: 'POST', json: { items: [{ product: 6, quantity: 1 }] } })
    expect(useCart.getState().items[0].quantity).toBe(4)
  })

  it('keeps the listed price only for discounted products', async () => {
    vi.mocked(api).mockResolvedValue(serverCart(1, { unit_price: '585.00' }))
    await loadServerCart()
    expect(useCart.getState().items[0]).toMatchObject({ price: 585, originalPrice: 780 })
    vi.mocked(api).mockResolvedValue(serverCart(1))
    await loadServerCart()
    expect(useCart.getState().items[0].originalPrice).toBeUndefined()
  })
})
