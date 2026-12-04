import { FileDown, FileText } from 'lucide-react'
import { useState } from 'react'

import { EmptyState } from '@/components/common/EmptyState'
import { PriceTag } from '@/components/common/PriceTag'
import { ErrorState } from '@/components/ErrorState'
import { DataTable, type Column } from '@/components/manage/DataTable'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/context/auth-context'
import { ApiError } from '@/lib/api'
import {
  downloadInvoicePdf,
  formatDateTime,
  listDeliveries,
  ORDER_STATUS_LABEL,
  type Delivery,
  type ManagedOrderStatus,
} from '@/lib/manage-orders'
import { toast } from '@/lib/toast'
import { useAsync } from '@/lib/use-async'

interface InvoiceRow {
  invoiceId: number
  invoiceNumber: string
  orderId: number
  orderStatus: ManagedOrderStatus
  orderedAt: string
  customerEmail: string
  itemCount: number
  total: number
}

/** One row per invoiced order, built from the delivery rows (each delivery is one order item). */
function toInvoiceRows(deliveries: Delivery[]): InvoiceRow[] {
  const byOrder = new Map<number, InvoiceRow>()
  for (const d of deliveries) {
    if (d.invoiceId === null) continue
    const row = byOrder.get(d.orderId)
    if (row) {
      row.itemCount += d.quantity
      row.total += d.totalPrice
    } else {
      byOrder.set(d.orderId, {
        invoiceId: d.invoiceId,
        invoiceNumber: d.invoiceNumber ?? '',
        orderId: d.orderId,
        orderStatus: d.orderStatus,
        orderedAt: d.orderedAt,
        customerEmail: d.customerEmail,
        itemCount: d.quantity,
        total: d.totalPrice,
      })
    }
  }
  return [...byOrder.values()]
}

/**
 * /manage/invoices — read-only invoice list with PDF downloads (KAN-61, Req 12).
 * Product managers: built from the deliveries endpoint, so it lists every invoice of an order
 * that has not been cancelled. Sales managers get the date-range list once KAN-78 adds its API.
 */
export function InvoicesPage() {
  const { user } = useAuth()
  if (user?.role !== 'product_manager') {
    return (
      <div className="space-y-6">
        <h1 className="type-title">Invoices</h1>
        <EmptyState
          icon={FileText}
          title="Invoices by date range are coming"
          hint="The sales manager's invoice list needs the invoices API from KAN-78. Until then, open an invoice from the customer's order."
        />
      </div>
    )
  }
  return <ProductManagerInvoices />
}

function ProductManagerInvoices() {
  const deliveries = useAsync(() => listDeliveries('all'), [])
  const [downloading, setDownloading] = useState<number>()
  const rows = toInvoiceRows(deliveries.data ?? [])

  async function download(row: InvoiceRow) {
    setDownloading(row.invoiceId)
    try {
      await downloadInvoicePdf(row.invoiceId, row.invoiceNumber)
    } catch (e) {
      toast.error(e instanceof ApiError && e.status !== 0 ? e.message : 'Could not download the invoice.')
    } finally {
      setDownloading(undefined)
    }
  }

  const columns: Column<InvoiceRow>[] = [
    {
      id: 'number',
      header: 'Invoice',
      sortValue: (r) => r.invoiceNumber,
      cell: (r) => (
        <div className="whitespace-nowrap">
          <p className="font-mono text-xs font-medium">{r.invoiceNumber}</p>
          <p className="text-xs text-muted-foreground">Order #{r.orderId}</p>
        </div>
      ),
    },
    {
      id: 'date',
      header: 'Ordered',
      sortValue: (r) => r.orderedAt,
      cell: (r) => <span className="whitespace-nowrap">{formatDateTime(r.orderedAt)}</span>,
    },
    { id: 'customer', header: 'Customer', sortValue: (r) => r.customerEmail },
    { id: 'items', header: 'Items', align: 'right', sortValue: (r) => r.itemCount },
    {
      id: 'total',
      header: 'Total',
      align: 'right',
      sortValue: (r) => r.total,
      cell: (r) => <PriceTag price={r.total} size="sm" className="justify-end" />,
    },
    {
      id: 'status',
      header: 'Order status',
      sortValue: (r) => r.orderStatus,
      cell: (r) => <Badge variant="outline">{ORDER_STATUS_LABEL[r.orderStatus] ?? r.orderStatus}</Badge>,
    },
    {
      id: 'pdf',
      header: 'PDF',
      align: 'right',
      cell: (r) => (
        <Button
          variant="outline"
          size="sm"
          disabled={downloading === r.invoiceId}
          onClick={() => void download(r)}
          aria-label={`Download invoice ${r.invoiceNumber}`}
        >
          <FileDown aria-hidden="true" /> {downloading === r.invoiceId ? 'Downloading…' : 'PDF'}
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <div>
        <h1 className="type-title">Invoices</h1>
        <p className="type-caption">Read only. Invoices are created automatically when a customer pays.</p>
      </div>
      {deliveries.error ? (
        <ErrorState message="We couldn't load the invoices." onRetry={deliveries.reload} />
      ) : (
        <DataTable
          caption="Invoices"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.invoiceId}
          loading={deliveries.loading}
          initialSort={{ columnId: 'date', direction: 'desc' }}
          empty={<EmptyState icon={FileText} title="No invoices yet" hint="They appear after the first paid order." />}
        />
      )}
    </div>
  )
}
