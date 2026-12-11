import { create } from 'zustand'

import { ApiError } from '@/lib/api'
import { addToWishlist, getWishlist, removeFromWishlist } from '@/lib/wishlist'

interface WishlistState {
  /** Ids of the saved products; the hearts everywhere read from this. */
  ids: number[]
  /** True once the list was loaded for the logged-in customer. */
  loaded: boolean
  /** Ids with a request in flight (their heart is disabled so a double click can't race). */
  pending: number[]
  load: () => Promise<void>
  clear: () => void
  /** Adds or removes. Updates the heart at once and puts it back if the request fails. Returns false on failure. */
  toggle: (productId: number) => Promise<boolean>
}

export const useWishlist = create<WishlistState>((set, get) => ({
  ids: [],
  loaded: false,
  pending: [],

  async load() {
    try {
      const items = await getWishlist()
      set({ ids: items.map((i) => i.product.id), loaded: true })
    } catch {
      /* hearts stay empty; the wishlist page shows its own error state */
    }
  },

  clear: () => set({ ids: [], loaded: false, pending: [] }),

  async toggle(productId) {
    const { ids, pending } = get()
    if (pending.includes(productId)) return false
    const wasSaved = ids.includes(productId)
    set({
      ids: wasSaved ? ids.filter((id) => id !== productId) : [productId, ...ids],
      pending: [...pending, productId],
    })
    try {
      if (wasSaved) await removeFromWishlist(productId)
      else await addToWishlist(productId)
      return true
    } catch (err) {
      // A 404 on delete means it was already gone: the heart is correct as it is.
      if (wasSaved && err instanceof ApiError && err.status === 404) return true
      set((s) => ({ ids: wasSaved ? [productId, ...s.ids] : s.ids.filter((id) => id !== productId) }))
      return false
    } finally {
      set((s) => ({ pending: s.pending.filter((id) => id !== productId) }))
    }
  },
}))
