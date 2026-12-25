import { FileDown, FileText, Printer } from 'lucide-react'
import { useState } from 'react'

import { EmptyState } from '@/components/common/EmptyState'
import { PriceTag } from '@/components/common/PriceTag'
import { ErrorState } from '@/components/ErrorState'
import { DataTable, type Column } from '@/components/manage/DataTable'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { downloadInvoicePdf, formatDateTime } from '@/lib/manage-orders'
import { defaultRange, exportInvoicesPdf, listInvoicesBetween, openPdf, type DateRange, type ManagedInvoice } from '@/lib/manage-sales'
import { toast } from '@/lib/toast'
import { useAsync } from '@/lib/use-async'
import { formatPrice } from '@/lib/utils'

import { DateRangeFields } from './DateRangeFields'

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError && e.status !== 0 ? e.message : fallback)

/**
 * Invoices in a date range (Req 11, backend KAN-78): view the list, open any invoice as a PDF,
 * or open every invoice of the range as one PDF to print or save.
 */
export function InvoicesPanel() {
  const [range, setRange] = useState<DateRange>(defaultRange)
  const valid = range.from <= range.to
  const invoices = useAsync(
    () => (valid ? listInvoicesBetween(range.from, range.to) : Promise.resolve([])),
    [range.from, range.to, valid],
  )
  const [busy, setBusy] = useState<'export' | number>()
  const rows = invoices.data ?? []
  const total = rows.reduce((sum, r) => sum + r.total, 0)

  async function exportAll() {
    setBusy('export')
    try {
      openPdf(await exportInvoicesPdf(range.from, range.to), `invoices-${range.from}-to-${range.to}.pdf`)
    } catch (e) {
      toast.error(errorText(e, 'Could not create the PDF.'))
    } finally {
      setBusy(undefined)
    }
  }

  async function downloadOne(invoice: ManagedInvoice) {
    setBusy(invoice.id)
    try {
      await downloadInvoicePdf(invoice.id, invoice.number)
    } catch (e) {
      toast.error(errorText(e, 'Could not download the invoice.'))
    } finally {
      setBusy(undefined)
    }
  }

  const columns: Column<ManagedInvoice>[] = [
    {
      id: 'number',
      header: 'Invoice',
      sortValue: (r) => r.number,
      cell: (r) => (
        <div className="whitespace-nowrap">
          <p className="font-mono text-xs font-medium">{r.number}</p>
          <p className="text-xs text-muted-foreground">Order #{r.orderId}</p>
        </div>
      ),
    },
    { id: 'date', header: 'Issued', sortValue: (r) => r.issuedAt, cell: (r) => <span className="whitespace-nowrap">{formatDateTime(r.issuedAt)}</span> },
    {
      id: 'customer',
      header: 'Customer',
      sortValue: (r) => r.customerName || r.customerEmail,
      cell: (r) => (
        <div className="min-w-40">
          <p>{r.customerName || '—'}</p>
          <p className="text-xs text-muted-foreground">{r.customerEmail}</p>
        </div>
      ),
    },
    { id: 'total', header: 'Total', align: 'right', sortValue: (r) => r.total, cell: (r) => <PriceTag price={r.total} size="sm" className="justify-end" /> },
    {
      id: 'pdf',
      header: 'PDF',
      align: 'right',
      cell: (r) => (
        <Button variant="ghost" size="icon" disabled={busy === r.id} onClick={() => void downloadOne(r)} aria-label={`Download invoice ${r.number}`}>
          <FileDown aria-hidden="true" />
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <DateRangeFields value={range} onChange={setRange} />
        <Button onClick={() => void exportAll()} disabled={!valid || rows.length === 0 || busy === 'export'}>
          <Printer aria-hidden="true" /> {busy === 'export' ? 'Preparing…' : 'Print / save all as PDF'}
        </Button>
      </div>

      {invoices.data && (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {rows.length} {rows.length === 1 ? 'invoice' : 'invoices'} · {formatPrice(total)} in total
        </p>
      )}

      {invoices.error ? (
        <ErrorState message={errorText(invoices.error, "We couldn't load the invoices.")} onRetry={invoices.reload} />
      ) : (
        <DataTable
          caption="Invoices in the selected range"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          loading={invoices.loading}
          initialSort={{ columnId: 'date', direction: 'desc' }}
          empty={<EmptyState icon={FileText} title="No invoices in this range" hint="Try a longer range." />}
        />
      )}
    </div>
  )
}
