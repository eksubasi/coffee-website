import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api'
import * as api from '@/lib/wishlist'
import { useWishlist } from '@/store/wishlist'

vi.mock('@/lib/wishlist', () => ({
  getWishlist: vi.fn(),
  addToWishlist: vi.fn(),
  removeFromWishlist: vi.fn(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  useWishlist.getState().clear()
})

describe('wishlist store', () => {
  it('loads the saved ids', async () => {
    vi.mocked(api.getWishlist).mockResolvedValue([
      { createdAt: '', product: { id: 3, name: 'A', model: '', price: 1, inStock: true } },
      { createdAt: '', product: { id: 5, name: 'B', model: '', price: 2, inStock: true } },
    ])
    await useWishlist.getState().load()
    expect(useWishlist.getState().ids).toEqual([3, 5])
    expect(useWishlist.getState().loaded).toBe(true)
  })

  it('adds a product at once and calls the API', async () => {
    vi.mocked(api.addToWishlist).mockResolvedValue()
    const pending = useWishlist.getState().toggle(3)
    expect(useWishlist.getState().ids).toEqual([3]) // heart is already on before the request ends
    expect(await pending).toBe(true)
    expect(api.addToWishlist).toHaveBeenCalledWith(3)
  })

  it('removes a saved product', async () => {
    useWishlist.setState({ ids: [3, 5] })
    vi.mocked(api.removeFromWishlist).mockResolvedValue()
    expect(await useWishlist.getState().toggle(3)).toBe(true)
    expect(useWishlist.getState().ids).toEqual([5])
    expect(api.removeFromWishlist).toHaveBeenCalledWith(3)
  })

  it('puts the heart back when adding fails', async () => {
    vi.mocked(api.addToWishlist).mockRejectedValue(new ApiError('boom', 500))
    expect(await useWishlist.getState().toggle(3)).toBe(false)
    expect(useWishlist.getState().ids).toEqual([])
  })

  it('puts the heart back when removing fails', async () => {
    useWishlist.setState({ ids: [3] })
    vi.mocked(api.removeFromWishlist).mockRejectedValue(new ApiError('boom', 500))
    expect(await useWishlist.getState().toggle(3)).toBe(false)
    expect(useWishlist.getState().ids).toEqual([3])
  })

  it('treats "already gone" (404) on remove as success', async () => {
    useWishlist.setState({ ids: [3] })
    vi.mocked(api.removeFromWishlist).mockRejectedValue(new ApiError('Not found.', 404))
    expect(await useWishlist.getState().toggle(3)).toBe(true)
    expect(useWishlist.getState().ids).toEqual([])
  })

  it('ignores a second click while the first request is running', async () => {
    let finish!: () => void
    vi.mocked(api.addToWishlist).mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    const first = useWishlist.getState().toggle(3)
    expect(await useWishlist.getState().toggle(3)).toBe(false)
    finish()
    await first
    expect(api.addToWishlist).toHaveBeenCalledTimes(1)
  })

  it('is emptied on logout', () => {
    useWishlist.setState({ ids: [3], loaded: true })
    useWishlist.getState().clear()
    expect(useWishlist.getState()).toMatchObject({ ids: [], loaded: false })
  })
})
