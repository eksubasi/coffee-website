import { Heart } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { useAuth } from '@/context/auth-context'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { useWishlist } from '@/store/wishlist'

interface WishlistButtonProps {
  productId: number
  productName: string
  className?: string
}

/** Heart toggle. Guests are sent to the login page; staff accounts don't have a wishlist, so nothing is shown. */
export function WishlistButton({ productId, productName, className }: WishlistButtonProps) {
  const { status, user } = useAuth()
  const saved = useWishlist((s) => s.ids.includes(productId))
  const busy = useWishlist((s) => s.pending.includes(productId))
  const navigate = useNavigate()
  const location = useLocation()

  if (status === 'loading' || (user && user.role !== 'customer')) return null

  const onClick = async () => {
    if (!user) {
      navigate('/login', { state: { from: location.pathname + location.search } })
      return
    }
    const ok = await useWishlist.getState().toggle(productId)
    if (!ok) toast.error('Could not update your wishlist. Please try again.')
    else toast.success(saved ? 'Removed from your wishlist.' : 'Saved to your wishlist.')
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      onClick={onClick}
      disabled={busy}
      aria-pressed={saved}
      aria-label={saved ? `Remove ${productName} from wishlist` : `Add ${productName} to wishlist`}
      className={cn('rounded-full bg-background/90 shadow-sm', className)}
      data-testid="wishlist-button"
      data-saved={saved}
    >
      <Heart className={cn('size-5', saved ? 'fill-destructive text-destructive' : 'text-muted-foreground')} aria-hidden="true" />
    </Button>
  )
}
