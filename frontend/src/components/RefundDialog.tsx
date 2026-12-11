import { useState } from 'react'

import { QuantitySelector } from '@/components/QuantitySelector'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ApiError, describeError } from '@/lib/api'
import { requestRefund, type OrderItem } from '@/lib/orders'
import { toast } from '@/lib/toast'
import { formatPrice } from '@/lib/utils'

interface RefundDialogProps {
  orderId: number
  item: OrderItem
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called after the request was accepted, so the page can reload the order. */
  onRequested: () => void
}

/** "Request refund" for one delivered order item (Req 16). The sales manager approves or declines it. */
export function RefundDialog({ orderId, item, open, onOpenChange, onRequested }: RefundDialogProps) {
  const [quantity, setQuantity] = useState(item.refundableQuantity)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const amount = item.unitPrice * quantity

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      await requestRefund(orderId, item.id, quantity, reason)
      toast.success('Refund requested. We will let you know when it is decided.')
      onOpenChange(false)
      onRequested()
    } catch (e) {
      const fallback = "We couldn't send your refund request."
      toast.error(e instanceof ApiError ? describeError(e.data, fallback) : fallback)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4" data-testid="refund-form">
          <DialogHeader>
            <DialogTitle>Request a refund</DialogTitle>
            <DialogDescription>{item.productName}: you paid {formatPrice(item.unitPrice)} each.</DialogDescription>
          </DialogHeader>

          {item.refundableQuantity > 1 && (
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium">How many?</span>
              <QuantitySelector value={quantity} max={item.refundableQuantity} onChange={setQuantity} label="refund quantity" size="sm" />
            </div>
          )}

          <div className="grid gap-2">
            <Label htmlFor="refund-reason">Reason (optional)</Label>
            <Textarea id="refund-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} />
          </div>

          <p className="text-sm" data-testid="refund-amount">
            You will get back <span className="font-semibold tabular-nums">{formatPrice(amount)}</span> to your card if it is approved.
          </p>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy} data-testid="refund-submit">
              {busy ? 'Sending…' : 'Send request'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
