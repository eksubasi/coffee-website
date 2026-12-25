import { Percent, Search, StopCircle } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { EmptyState } from '@/components/common/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { FormField } from '@/components/FormField'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { ApiError } from '@/lib/api'
import { formatDateTime } from '@/lib/manage-orders'
import {
  createDiscount,
  daysAgo,
  isoDay,
  listDiscounts,
  listPricing,
  stopDiscount,
  type Discount,
  type PricedProduct,
} from '@/lib/manage-sales'
import { toast } from '@/lib/toast'
import { useAsync } from '@/lib/use-async'
import { formatPrice } from '@/lib/utils'

/** Discounted price, rounded half-up to kuruş with whole-number maths like the backend (499.90 at 25% = 374.93). */
function discounted(price: number, percent: number): number {
  return Math.round((Math.round(price * 100) * (100 - percent)) / 100) / 100
}

/** End of a local calendar day, as an ISO timestamp the backend accepts. */
function endOfDay(day: string): string {
  return new Date(`${day}T23:59:59`).toISOString()
}

function startOfDay(day: string): string {
  return new Date(`${day}T00:00:00`).toISOString()
}

/**
 * Discount campaigns (Req 11): choose products, a rate and dates; the new prices show in the
 * store at once and customers who have those products in their wishlist get an email (KAN-77).
 */
export function DiscountsPanel() {
  const products = useAsync(listPricing, [])
  const discounts = useAsync(listDiscounts, [])
  const [toStop, setToStop] = useState<Discount>()

  async function confirmStop() {
    if (!toStop) return
    try {
      await stopDiscount(toStop.id)
      toast.success('Campaign stopped. Prices are back to normal.')
      discounts.reload()
      products.reload()
    } catch (e) {
      toast.error(e instanceof ApiError && e.status !== 0 ? e.message : 'Could not stop the campaign.')
      throw e
    }
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,26rem)_1fr]">
      {products.error ? (
        <ErrorState message="We couldn't load the products." onRetry={products.reload} />
      ) : products.loading || !products.data ? (
        <Skeleton className="h-96 w-full" aria-label="Loading products" />
      ) : (
        <DiscountForm
          products={products.data}
          onCreated={() => {
            discounts.reload()
            products.reload()
          }}
        />
      )}

      <section className="space-y-3" aria-labelledby="campaigns-heading">
        <h3 id="campaigns-heading" className="font-semibold">
          Campaigns
        </h3>
        {discounts.error ? (
          <ErrorState message="We couldn't load the campaigns." onRetry={discounts.reload} />
        ) : discounts.loading ? (
          <Skeleton className="h-40 w-full" />
        ) : !discounts.data?.length ? (
          <EmptyState icon={Percent} title="No campaigns yet" hint="Create one with the form." />
        ) : (
          <ul className="space-y-3">
            {discounts.data.map((d) => (
              <li key={d.id} className="rounded-xl border bg-card p-4" data-testid="discount-campaign">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <p className="flex items-center gap-2 font-semibold">
                      {Math.round(d.rate * 100)}% off
                      <Badge
                        variant="outline"
                        className={
                          d.isActive
                            ? 'border-success/30 bg-success/10 text-success'
                            : 'border-border bg-muted text-muted-foreground'
                        }
                      >
                        {d.isActive ? 'Running' : new Date(d.startsAt) > new Date() ? 'Scheduled' : 'Ended'}
                      </Badge>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(d.startsAt)} → {formatDateTime(d.endsAt)}
                      {d.createdBy && ` · by ${d.createdBy}`}
                    </p>
                  </div>
                  {new Date(d.endsAt) > new Date() && (
                    <Button variant="outline" size="sm" onClick={() => setToStop(d)}>
                      <StopCircle aria-hidden="true" /> Stop
                    </Button>
                  )}
                </div>
                <ul className="mt-3 flex flex-wrap gap-1.5">
                  {d.products.map((p) => (
                    <li key={p.id} className="rounded-full bg-secondary px-2.5 py-1 text-xs">
                      {p.name}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={toStop !== undefined}
        onOpenChange={(open) => !open && setToStop(undefined)}
        title={`Stop the ${toStop ? Math.round(toStop.rate * 100) : ''}% campaign?`}
        description="Its products go back to their normal price right away. Orders already placed keep the price they were bought at."
        confirmLabel="Stop campaign"
        destructive
        onConfirm={confirmStop}
      />
    </div>
  )
}

type FormErrors = { products?: string; percent?: string; start?: string; end?: string }

function DiscountForm({ products, onCreated }: { products: PricedProduct[]; onCreated: () => void }) {
  const [selected, setSelected] = useState<number[]>([])
  const [percent, setPercent] = useState('20')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState(() => daysAgo(-7))
  const [filter, setFilter] = useState('')
  const [errors, setErrors] = useState<FormErrors>({})
  const [formError, setFormError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const rate = Number(percent) / 100
  const needle = filter.trim().toLowerCase()
  const visible = products.filter((p) => !needle || `${p.name} ${p.categoryName}`.toLowerCase().includes(needle))
  const chosen = products.filter((p) => selected.includes(p.id))

  function toggle(id: number) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setFormError(undefined)
    const found: FormErrors = {}
    if (selected.length === 0) found.products = 'Choose at least one product.'
    const p = Number(percent)
    if (!Number.isInteger(p) || p < 1 || p > 99) found.percent = 'Enter a whole percentage from 1 to 99.'
    if (!end) found.end = 'Choose when the campaign ends.'
    else if (end < isoDay(new Date())) found.end = 'The end date must be today or later.'
    if (start && end && start > end) found.start = 'The start date must be before the end date.'
    setErrors(found)
    if (Object.keys(found).length > 0) return

    setBusy(true)
    try {
      await createDiscount({
        productIds: selected,
        percent: p,
        startsAt: start && start > isoDay(new Date()) ? startOfDay(start) : undefined,
        endsAt: endOfDay(end),
      })
      toast.success(`${p}% discount created for ${selected.length} product(s).`)
      setSelected([])
      onCreated()
    } catch (e) {
      const data = e instanceof ApiError ? (e.data as Record<string, unknown> | undefined) : undefined
      const pick = (k: string) => (data && data[k] ? ([] as unknown[]).concat(data[k]).join(' ') : undefined)
      const fromServer: FormErrors = { products: pick('product_ids'), percent: pick('rate'), start: pick('starts_at'), end: pick('ends_at') }
      if (Object.values(fromServer).some(Boolean)) setErrors(fromServer)
      else setFormError(e instanceof ApiError && e.status !== 0 ? e.message : 'Could not reach the server. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4 rounded-xl border bg-card p-5" aria-label="New discount campaign">
      <h3 className="font-semibold">New campaign</h3>
      {formError && (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Products ({selected.length} selected)</legend>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter…"
            aria-label="Filter products to discount"
            className="pl-9"
          />
        </div>
        <ul className="max-h-56 space-y-0.5 overflow-y-auto rounded-md border p-1" aria-describedby={errors.products ? 'discount-products-error' : undefined}>
          {visible.map((p) => (
            <li key={p.id}>
              <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted">
                <input type="checkbox" checked={selected.includes(p.id)} onChange={() => toggle(p.id)} className="size-4 accent-primary" />
                <span className="flex-1">{p.name}</span>
                <span className="tabular-nums text-xs text-muted-foreground">{formatPrice(p.price)}</span>
              </label>
            </li>
          ))}
        </ul>
        {errors.products && (
          <p id="discount-products-error" className="text-xs text-destructive">
            {errors.products}
          </p>
        )}
      </fieldset>

      <div className="max-w-40">
        <FormField id="discount-percent" label="Discount %" type="number" min="1" max="99" step="1" inputMode="numeric" value={percent} onChange={(e) => setPercent(e.target.value)} error={errors.percent} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="discount-start" label="Starts (optional)" type="date" min={isoDay(new Date())} value={start} onChange={(e) => setStart(e.target.value)} error={errors.start} hint="Empty: now" />
        <FormField id="discount-end" label="Ends" type="date" min={isoDay(new Date())} value={end} onChange={(e) => setEnd(e.target.value)} error={errors.end} />
      </div>

      {chosen.length > 0 && rate > 0 && rate < 1 && (
        <div className="rounded-lg bg-muted/60 p-3 text-xs" aria-live="polite">
          <p className="mb-1 font-medium">New prices</p>
          <ul className="space-y-0.5">
            {chosen.slice(0, 5).map((p) => (
              <li key={p.id} className="flex justify-between gap-3 tabular-nums">
                <span className="truncate">{p.name}</span>
                <span>
                  <s className="text-muted-foreground">{formatPrice(p.price)}</s> → {formatPrice(discounted(p.price, Number(percent)))}
                </span>
              </li>
            ))}
            {chosen.length > 5 && <li className="text-muted-foreground">and {chosen.length - 5} more</li>}
          </ul>
        </div>
      )}

      <p className="text-xs text-muted-foreground">Customers who saved these products in their wishlist get an email.</p>
      <Button type="submit" disabled={busy} className="w-full">
        {busy ? 'Creating…' : 'Create campaign'}
      </Button>
    </form>
  )
}
