import { CheckCircle2, FileDown, PackageCheck } from 'lucide-react'
import { useState } from 'react'

import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { EmptyState } from '@/components/common/EmptyState'
import { PriceTag } from '@/components/common/PriceTag'
import { ErrorState } from '@/components/ErrorState'
import { DataTable, type Column } from '@/components/manage/DataTable'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import {
  completeDelivery,
  downloadInvoicePdf,
  formatDateTime,
  listDeliveries,
  NEXT_STATUSES,
  ORDER_STATUS_LABEL,
  setOrderStatus,
  type Delivery,
  type ManagedOrderStatus,
} from '@/lib/manage-orders'
import { toast } from '@/lib/toast'
import { useAsync } from '@/lib/use-async'
import { cn } from '@/lib/utils'

type Filter = 'pending' | 'completed' | 'all'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'completed', label: 'Completed' },
  { value: 'all', label: 'All' },
]

const STATUS_STYLE: Record<ManagedOrderStatus, string> = {
  processing: 'border-warning/30 bg-warning/10 text-warning',
  'in-transit': 'border-accent-strong/30 bg-accent/10 text-accent-strong',
  delivered: 'border-success/30 bg-success/10 text-success',
  cancelled: 'border-destructive/30 bg-destructive/10 text-destructive',
  refunded: 'border-border bg-muted text-muted-foreground',
}

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError && e.status !== 0 ? e.message : fallback)

interface StatusChange {
  orderId: number
  to: ManagedOrderStatus
}

/**
 * /manage/deliveries — the delivery list for product managers (KAN-60, Req 12 + Req 3).
 * Each row is one order item. Order status moves forward only (processing -> in transit ->
 * delivered); completing every delivery of an order marks the order delivered automatically.
 * The customer's order history shows the new status straight away.
 */
export function DeliveriesPage() {
  const [filter, setFilter] = useState<Filter>('pending')
  const deliveries = useAsync(() => listDeliveries(filter), [filter])
  const [statusChange, setStatusChange] = useState<StatusChange>()
  const [completing, setCompleting] = useState<number>()

  async function confirmStatusChange() {
    if (!statusChange) return
    try {
      await setOrderStatus(statusChange.orderId, statusChange.to)
      toast.success(`Order #${statusChange.orderId} is now ${ORDER_STATUS_LABEL[statusChange.to].toLowerCase()}.`)
      deliveries.reload()
    } catch (e) {
      toast.error(errorText(e, 'Could not change the order status.'))
      if (e instanceof ApiError && e.status === 409) {
        deliveries.reload() // the status changed elsewhere; show the current one
        return
      }
      throw e
    }
  }

  async function markCompleted(delivery: Delivery) {
    setCompleting(delivery.id)
    try {
      await completeDelivery(delivery.id)
      toast.success(`Delivery #${delivery.id} (${delivery.productName}) is completed.`)
      deliveries.reload()
    } catch (e) {
      toast.error(errorText(e, 'Could not complete the delivery.'))
    } finally {
      setCompleting(undefined)
    }
  }

  async function downloadInvoice(delivery: Delivery) {
    if (delivery.invoiceId === null) return
    try {
      await downloadInvoicePdf(delivery.invoiceId, delivery.invoiceNumber ?? '')
    } catch (e) {
      toast.error(errorText(e, 'Could not download the invoice.'))
    }
  }

  const columns: Column<Delivery>[] = [
    {
      id: 'id',
      header: 'Delivery',
      sortValue: (d) => d.id,
      cell: (d) => (
        <div className="whitespace-nowrap">
          <p className="font-medium">#{d.id}</p>
          <p className="text-xs text-muted-foreground">Order #{d.orderId}</p>
        </div>
      ),
    },
    {
      id: 'customer',
      header: 'Customer',
      sortValue: (d) => d.customerEmail,
      cell: (d) => (
        <div className="min-w-40">
          <p>{d.customerEmail}</p>
          <p className="text-xs text-muted-foreground">Customer ID {d.customerId}</p>
        </div>
      ),
    },
    {
      id: 'product',
      header: 'Product',
      sortValue: (d) => d.productName,
      cell: (d) => (
        <div className="min-w-40">
          <p>{d.productName}</p>
          <p className="text-xs text-muted-foreground">Quantity {d.quantity}</p>
        </div>
      ),
    },
    {
      id: 'total',
      header: 'Total',
      align: 'right',
      sortValue: (d) => d.totalPrice,
      cell: (d) => <PriceTag price={d.totalPrice} size="sm" className="justify-end" />,
    },
    {
      id: 'address',
      header: 'Address',
      cell: (d) => <p className="min-w-48 max-w-64 whitespace-pre-line text-xs">{d.address}</p>,
    },
    {
      id: 'status',
      header: 'Order status',
      sortValue: (d) => d.orderStatus,
      cell: (d) => <OrderStatusControl delivery={d} onChange={(to) => setStatusChange({ orderId: d.orderId, to })} />,
    },
    {
      id: 'completed',
      header: 'Delivery',
      sortValue: (d) => d.completedAt ?? '',
      cell: (d) =>
        d.isCompleted ? (
          <span className="inline-flex items-center gap-1 whitespace-nowrap text-success">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <span>
              Completed
              <span className="block text-xs text-muted-foreground">{formatDateTime(d.completedAt)}</span>
            </span>
          </span>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={completing === d.id}
            onClick={() => void markCompleted(d)}
            aria-label={`Mark delivery ${d.id} completed`}
          >
            <PackageCheck aria-hidden="true" /> {completing === d.id ? 'Saving…' : 'Mark completed'}
          </Button>
        ),
    },
    {
      id: 'invoice',
      header: 'Invoice',
      align: 'right',
      cell: (d) =>
        d.invoiceId === null ? (
          <span className="text-xs text-muted-foreground">None</span>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void downloadInvoice(d)}
            aria-label={`Download invoice ${d.invoiceNumber ?? ''} for order ${d.orderId}`}
            title={d.invoiceNumber ?? undefined}
          >
            <FileDown aria-hidden="true" />
          </Button>
        ),
    },
  ]

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="type-title">Deliveries</h1>
          <p className="type-caption">
            One row per ordered product. Completing every delivery of an order marks the order delivered.
          </p>
        </div>
        <div role="group" aria-label="Show deliveries" className="inline-flex rounded-lg border bg-card p-1">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              aria-pressed={filter === f.value}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                filter === f.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {deliveries.error ? (
        <ErrorState message="We couldn't load the deliveries." onRetry={deliveries.reload} />
      ) : (
        <DataTable
          caption="Deliveries"
          columns={columns}
          rows={deliveries.data ?? []}
          rowKey={(d) => d.id}
          loading={deliveries.loading}
          initialSort={{ columnId: 'id', direction: 'asc' }}
          empty={
            <EmptyState
              icon={PackageCheck}
              title={filter === 'pending' ? 'No deliveries waiting' : 'No deliveries yet'}
              hint={filter === 'pending' ? 'New orders appear here after checkout.' : undefined}
            />
          }
        />
      )}

      <ConfirmDialog
        open={statusChange !== undefined}
        onOpenChange={(open) => !open && setStatusChange(undefined)}
        title={
          statusChange
            ? `Mark order #${statusChange.orderId} as ${ORDER_STATUS_LABEL[statusChange.to].toLowerCase()}?`
            : ''
        }
        description="This applies to every product in the order, the customer sees it in their order history, and it can't be moved back."
        confirmLabel="Change status"
        onConfirm={confirmStatusChange}
      />
    </div>
  )
}

/** Current status badge, plus a dropdown with the statuses the order may move to next. */
function OrderStatusControl({ delivery, onChange }: { delivery: Delivery; onChange: (to: ManagedOrderStatus) => void }) {
  const next = NEXT_STATUSES[delivery.orderStatus] ?? []
  return (
    <div className="flex min-w-36 flex-col items-start gap-1.5">
      <Badge variant="outline" className={STATUS_STYLE[delivery.orderStatus]}>
        {ORDER_STATUS_LABEL[delivery.orderStatus] ?? delivery.orderStatus}
      </Badge>
      {next.length > 0 && (
        <select
          // Always shows the prompt; picking an option opens the confirm dialog.
          value=""
          onChange={(e) => e.target.value && onChange(e.target.value as ManagedOrderStatus)}
          aria-label={`Change status of order ${delivery.orderId}`}
          className="h-8 rounded-md border bg-background px-2 text-xs shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <option value="">Change to…</option>
          {next.map((s) => (
            <option key={s} value={s}>
              {ORDER_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}
