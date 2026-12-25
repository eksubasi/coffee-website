import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { ErrorState } from '@/components/ErrorState'
import { Invoice } from '@/components/Invoice'
import { RefundDialog } from '@/components/RefundDialog'
import { OrderStatusChip } from '@/components/OrderStatusChip'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ApiError, describeError } from '@/lib/api'
import { cancelOrder, getOrder, REFUND_LABEL, type Order, type OrderItem, type RefundStatus } from '@/lib/orders'
import { toast } from '@/lib/toast'
import { useAsync } from '@/lib/use-async'
import { cn, formatPrice } from '@/lib/utils'
import { usePageTitle } from '@/lib/use-page-title'

const REFUND_STYLE: Record<RefundStatus, string> = {
  requested: 'border-accent/40 bg-accent/10 text-foreground',
  approved: 'border-success/30 bg-success/10 text-success',
  rejected: 'border-destructive/30 bg-destructive/10 text-destructive',
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
}

export function OrderDetailPage() {
  const { id = '' } = useParams()
  usePageTitle(`Order #${id}`)
  const { data: loaded, error, loading, reload: retry } = useAsync(() => getOrder(id), [id])
  // Set after a successful cancel, so the page updates without reloading.
  const [cancelled, setCancelled] = useState<Order>()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [refundItem, setRefundItem] = useState<OrderItem>()
  const order = cancelled && cancelled.id === loaded?.id ? cancelled : loaded

  async function handleCancel() {
    if (!order) return
    try {
      setCancelled(await cancelOrder(order.id))
      toast.success(`Order #${order.id} was cancelled.`)
    } catch (e) {
      const message = e instanceof ApiError ? describeError(e.data, "We couldn't cancel this order.") : "We couldn't cancel this order."
      toast.error(message)
      // 400: the order was shipped in the meantime; show its real status.
      if (e instanceof ApiError && e.status === 400) {
        setConfirmOpen(false)
        retry()
      }
      throw e
    }
  }

  if (loading) return <Skeleton className="h-64 w-full" aria-label="Loading the order" />
  if (error instanceof ApiError && error.status === 404) {
    return (
      <div className="space-y-4 py-10 text-center" data-testid="order-not-found">
        <h1 className="text-2xl font-bold">Order not found</h1>
        <Button asChild>
          <Link to="/orders">Back to my orders</Link>
        </Button>
      </div>
    )
  }
  if (error || !order) return <ErrorState message="We couldn't load this order." onRetry={retry} />

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h1 className="text-2xl font-bold">Order #{order.id}</h1>
        <OrderStatusChip status={order.status} />
      </div>

      <section className="space-y-3 rounded-xl border bg-card p-5 print:hidden" aria-label="Order items">
        <ul className="divide-y" data-testid="order-items">
          {order.items.map((item) => (
            <li key={item.id} className="space-y-2 py-2 text-sm" data-testid="order-item">
              <div className="flex justify-between gap-3">
                <Link to={`/product/${item.productId}`} className="hover:text-primary">
                  {item.quantity} × {item.productName}
                  {item.discountRate > 0 && (
                    <span className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive" data-testid="item-discount">
                      −{Math.round(item.discountRate * 100)}%
                    </span>
                  )}
                </Link>
                <span className="tabular-nums">{formatPrice(item.total)}</span>
              </div>
              {(item.refunds.length > 0 || item.refundableQuantity > 0) && (
                <div className="flex flex-wrap items-center gap-2">
                  {item.refunds.map((refund) => (
                    <Badge key={refund.id} variant="outline" className={cn(REFUND_STYLE[refund.status])} data-testid="refund-status">
                      {REFUND_LABEL[refund.status]}: {refund.quantity} × · {formatPrice(refund.amount)}
                    </Badge>
                  ))}
                  {item.refundableQuantity > 0 && (
                    <Button size="sm" variant="outline" onClick={() => setRefundItem(item)} data-testid="request-refund">
                      Request refund
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        <p className="flex justify-between border-t pt-3 font-semibold">
          <span>Total</span>
          <span>{formatPrice(order.total)}</span>
        </p>
        {order.status === 'delivered' && order.refundDeadline && (
          <p className="text-sm text-muted-foreground" data-testid="refund-deadline">
            Refunds can be requested until {formatDate(order.refundDeadline)}.
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          Delivery address: <span className="whitespace-pre-line text-foreground">{order.address}</span>
        </p>
      </section>

      <Invoice order={order} />

      <div className="flex flex-wrap gap-3 print:hidden">
        <Button asChild variant="outline">
          <Link to="/orders">Back to my orders</Link>
        </Button>
        {order.status === 'processing' && (
          <Button variant="destructive" onClick={() => setConfirmOpen(true)} data-testid="cancel-order">
            Cancel order
          </Button>
        )}
      </div>

      {refundItem && (
        <RefundDialog
          key={refundItem.id}
          orderId={order.id}
          item={refundItem}
          open
          onOpenChange={(open) => !open && setRefundItem(undefined)}
          onRequested={retry}
        />
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Cancel order #${order.id}?`}
        description="Your order will not be shipped. This cannot be undone."
        confirmLabel="Cancel order"
        cancelLabel="Keep order"
        destructive
        onConfirm={handleCancel}
      />
    </div>
  )
}