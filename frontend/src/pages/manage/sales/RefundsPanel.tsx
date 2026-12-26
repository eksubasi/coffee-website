import { Check, Undo2, X } from 'lucide-react'
import { useState } from 'react'

import { EmptyState } from '@/components/common/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ApiError } from '@/lib/api'
import { formatDateTime } from '@/lib/manage-orders'
import { decideRefund, listRefunds, type ManagedRefund, type RefundStatus } from '@/lib/manage-sales'
import { toast } from '@/lib/toast'
import { useAsync } from '@/lib/use-async'
import { formatPrice } from '@/lib/utils'

const TABS: { value: RefundStatus; label: string }[] = [
  { value: 'requested', label: 'Waiting' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
]

const STYLE: Record<RefundStatus, string> = {
  requested: 'border-warning/30 bg-warning/10 text-warning',
  approved: 'border-success/30 bg-success/10 text-success',
  rejected: 'border-destructive/30 bg-destructive/10 text-destructive',
}

/**
 * Return requests (Req 16, backend KAN-81/82). Approving refunds the price the customer
 * actually paid (discount included), puts the items back in stock and emails the customer;
 * it is only allowed once the product has been received back.
 */
export function RefundsPanel() {
  const [tab, setTab] = useState<RefundStatus>('requested')
  const refunds = useAsync(() => listRefunds(tab), [tab])
  const [decided, setDecided] = useState<Record<number, RefundStatus>>({})
  const visible = (refunds.data ?? []).filter((r) => (decided[r.id] ?? r.status) === tab)

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        setTab(value as RefundStatus)
        setDecided({})
      }}
      className="space-y-4"
    >
      <TabsList aria-label="Refund status" className="rounded-lg border bg-card p-1">
        {TABS.map((t) => (
          <TabsTrigger
            key={t.value}
            value={t.value}
            className="rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
          >
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>

      {TABS.map((t) => (
        <TabsContent key={t.value} value={t.value}>
          {refunds.error ? (
            <ErrorState message="We couldn't load the refund requests." onRetry={refunds.reload} />
          ) : refunds.loading ? (
            <Skeleton className="h-40 w-full" />
          ) : visible.length === 0 ? (
            <EmptyState icon={Undo2} title={tab === 'requested' ? 'No requests waiting' : `No ${tab} refunds`} />
          ) : (
            <ul className="space-y-3">
              {visible.map((r) => (
                <RefundCard key={r.id} refund={r} onDecided={(status) => setDecided((d) => ({ ...d, [r.id]: status }))} />
              ))}
            </ul>
          )}
        </TabsContent>
      ))}
    </Tabs>
  )
}

function RefundCard({ refund: r, onDecided }: { refund: ManagedRefund; onDecided: (s: RefundStatus) => void }) {
  const [received, setReceived] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  async function decide(decision: 'approve' | 'reject') {
    setBusy(true)
    try {
      const saved = await decideRefund(r.id, decision, note.trim())
      onDecided(saved.status)
      toast.success(
        decision === 'approve'
          ? `Refunded ${formatPrice(saved.refundAmount)} to the customer's card. Stock restored.`
          : 'Request rejected. The customer sees this on their order page.',
      )
    } catch (e) {
      toast.error(e instanceof ApiError && e.status !== 0 ? e.message : 'Could not save the decision.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="rounded-xl border bg-card p-5" data-testid="refund-request">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="font-medium">
            {r.quantity} × {r.productName}
          </p>
          <p className="text-xs text-muted-foreground">
            Order #{r.orderId} ({formatDateTime(r.orderCreatedAt)}) · {r.customerEmail} · requested {formatDateTime(r.createdAt)}
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold tabular-nums">{formatPrice(r.refundAmount)}</p>
          <Badge variant="outline" className={STYLE[r.status]}>
            {TABS.find((t) => t.value === r.status)?.label}
          </Badge>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Paid {formatPrice(r.unitPrice)} each{r.discountRate ? ` (with ${Math.round(r.discountRate * 100)}% discount)` : ''}.
      </p>
      {r.reason && <p className="mt-3 whitespace-pre-line rounded-lg bg-muted/60 p-3 text-sm">“{r.reason}”</p>}

      {r.status === 'requested' ? (
        <div className="mt-4 space-y-3 border-t pt-4">
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Note (optional)</span>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={received} onChange={(e) => setReceived(e.target.checked)} className="size-4 accent-primary" />
              The product has been received back
            </label>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void decide('reject')}>
                <X aria-hidden="true" /> Reject
              </Button>
              <Button size="sm" disabled={busy || !received} onClick={() => void decide('approve')} title={received ? undefined : 'Tick “received back” first'}>
                <Check aria-hidden="true" /> Approve refund
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
          {r.decidedBy ? `Decided by ${r.decidedBy}` : 'Decided'}
          {r.decidedAt && `, ${formatDateTime(r.decidedAt)}`}
          {r.refundReference && ` · ref ${r.refundReference}`}
          {r.refundedToLast4 && ` · card •••• ${r.refundedToLast4}`}
          {r.decisionNote && ` · “${r.decisionNote}”`}
        </p>
      )}
    </li>
  )
}
