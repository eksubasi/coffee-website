import { useEffect } from 'react'

import { useAuth } from '@/context/auth-context'
import { useWishlist } from '@/store/wishlist'

/** Loads the customer's wishlist after login and empties it on logout, so the hearts are always right. */
export function useWishlistSync() {
  const { user } = useAuth()
  const isCustomer = user?.role === 'customer'
  const userId = user?.id

  useEffect(() => {
    if (isCustomer) void useWishlist.getState().load()
    else useWishlist.getState().clear()
  }, [isCustomer, userId])
}
