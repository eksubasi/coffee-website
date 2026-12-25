import { Link } from 'react-router-dom'

import { ErrorState } from '@/components/ErrorState'
import { ProductImage } from '@/components/ProductImage'
import { EmptyState } from '@/components/common/EmptyState'
import { PriceTag } from '@/components/common/PriceTag'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/lib/toast'
import { useAsync } from '@/lib/use-async'
import { getWishlist, type WishlistItem } from '@/lib/wishlist'
import { cn } from '@/lib/utils'
import { useWishlist } from '@/store/wishlist'
import { usePageTitle } from '@/lib/use-page-title'
import { useState } from 'react'

export function WishlistPage() {
  usePageTitle('Wishlist')
  const { data, error, loading, reload } = useAsync(getWishlist, [])
  // Products removed on this page disappear at once without refetching the list.
  const [removed, setRemoved] = useState<number[]>([])

  if (loading) return <Skeleton className="h-48 w-full" aria-label="Loading your wishlist" />
  if (error || !data) return <ErrorState message="We couldn't load your wishlist." onRetry={reload} />

  const items = data.filter((item) => !removed.includes(item.product.id))

  async function remove(item: WishlistItem) {
    // Only an item that is saved is removed (toggle would add it back otherwise).
    const ok = await useWishlist.getState().toggle(item.product.id)
    if (ok) setRemoved((current) => [...current, item.product.id])
    else toast.error('Could not remove it. Please try again.')
  }

  return (
    <section aria-labelledby="wishlist-heading" className="space-y-6">
      <h1 id="wishlist-heading" className="text-3xl font-bold">
        My wishlist
        <span className="ml-3 text-base font-normal text-muted-foreground" data-testid="wishlist-count">
          {items.length} {items.length === 1 ? 'product' : 'products'}
        </span>
      </h1>

      {items.length === 0 ? (
        <div className="space-y-4">
          <EmptyState title="Your wishlist is empty" hint="Tap the heart on a product to save it for later." />
          <Button asChild>
            <Link to="/">Browse the shop</Link>
          </Button>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="wishlist-list">
          {items.map((item) => (
            <li key={item.product.id} data-testid="wishlist-item">
              <Card className="h-full gap-0 overflow-hidden py-0">
                <Link
                  to={`/product/${item.product.id}`}
                  className="block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <ProductImage
                    src={item.product.imageUrl}
                    alt={item.product.name}
                    className={cn('aspect-[4/3] w-full', !item.product.inStock && 'opacity-60')}
                  />
                </Link>
                <CardContent className="flex flex-1 flex-col gap-2 p-4">
                  <h2 className="font-medium leading-snug">
                    <Link to={`/product/${item.product.id}`} className="hover:text-primary hover:underline">
                      {item.product.name}
                    </Link>
                  </h2>
                  <PriceTag price={item.product.price} />
                  <Badge
                    variant="outline"
                    className={item.product.inStock ? 'border-success/30 bg-success/10 text-success' : 'border-destructive/30 bg-destructive/10 text-destructive'}
                  >
                    {item.product.inStock ? 'In stock' : 'Out of stock'}
                  </Badge>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-auto self-start"
                    onClick={() => void remove(item)}
                    aria-label={`Remove ${item.product.name} from wishlist`}
                    data-testid="wishlist-remove"
                  >
                    Remove
                  </Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
