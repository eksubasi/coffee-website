import { Check, Search } from 'lucide-react'
import { useState } from 'react'

import { EmptyState } from '@/components/common/EmptyState'
import { PriceTag } from '@/components/common/PriceTag'
import { ErrorState } from '@/components/ErrorState'
import { DataTable, type Column } from '@/components/manage/DataTable'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ApiError } from '@/lib/api'
import { listPricing, setPrice, type PricedProduct } from '@/lib/manage-sales'
import { toast } from '@/lib/toast'
import { useAsync } from '@/lib/use-async'

/**
 * Price table (Req 11): the sales manager sets the base price of any product. A running
 * discount is applied on top of the new price automatically; orders already placed keep the
 * price they were bought at.
 */
export function PricesPanel() {
  const pricing = useAsync(listPricing, [])
  const [saved, setSaved] = useState<Record<number, PricedProduct>>({})
  const [query, setQuery] = useState('')

  const needle = query.trim().toLowerCase()
  const rows = (pricing.data ?? [])
    .map((p) => saved[p.id] ?? p)
    .filter((p) => !needle || `${p.name} ${p.model} ${p.categoryName}`.toLowerCase().includes(needle))

  const columns: Column<PricedProduct>[] = [
    {
      id: 'name',
      header: 'Product',
      sortValue: (p) => p.name,
      cell: (p) => (
        <div className="min-w-44">
          <p className="font-medium">{p.name}</p>
          <p className="text-xs text-muted-foreground">
            {p.model} · {p.categoryName}
          </p>
        </div>
      ),
    },
    {
      id: 'now',
      header: 'Customers pay',
      align: 'right',
      sortValue: (p) => p.discountedPrice,
      cell: (p) => (
        <PriceTag
          price={p.discountedPrice}
          originalPrice={p.discountRate ? p.price : undefined}
          size="sm"
          className="justify-end"
        />
      ),
    },
    {
      id: 'price',
      header: 'Base price',
      align: 'right',
      sortValue: (p) => p.price,
      cell: (p) => <PriceEditor key={`${p.id}-${p.price}`} product={p} onSaved={(next) => setSaved((s) => ({ ...s, [next.id]: next }))} />,
    },
  ]

  return (
    <div className="space-y-4">
      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter products…"
          aria-label="Filter products"
          className="pl-9"
        />
      </div>
      {pricing.error ? (
        <ErrorState message="We couldn't load the prices." onRetry={pricing.reload} />
      ) : (
        <DataTable
          caption="Product prices"
          columns={columns}
          rows={rows}
          rowKey={(p) => p.id}
          loading={pricing.loading}
          initialSort={{ columnId: 'name', direction: 'asc' }}
          empty={<EmptyState title="No products match" hint="Clear the filter to see every product." />}
        />
      )}
    </div>
  )
}

function PriceEditor({ product, onSaved }: { product: PricedProduct; onSaved: (p: PricedProduct) => void }) {
  const [value, setValue] = useState(product.price.toFixed(2))
  const [busy, setBusy] = useState(false)
  const parsed = Number(value)
  const valid = value.trim() !== '' && Number.isFinite(parsed) && parsed > 0
  const changed = valid && Math.round(parsed * 100) !== Math.round(product.price * 100)

  async function save() {
    if (!changed) return
    setBusy(true)
    try {
      const next = await setPrice(product.id, parsed)
      onSaved(next)
      toast.success(`${next.name}: price saved.`)
    } catch (e) {
      toast.error(e instanceof ApiError && e.status !== 0 ? e.message : 'Could not save the price.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="flex items-center justify-end gap-1"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <span className="text-sm text-muted-foreground" aria-hidden="true">
        ₺
      </span>
      <input
        type="number"
        min="0.01"
        step="0.01"
        inputMode="decimal"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        disabled={busy}
        aria-label={`Base price of ${product.name} in TRY`}
        aria-invalid={valid ? undefined : true}
        className="h-8 w-28 rounded-md border border-input bg-background px-2 text-right text-sm tabular-nums shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive"
      />
      <Button type="submit" size="icon-sm" variant={changed ? 'default' : 'ghost'} disabled={busy || !changed} aria-label={`Save price of ${product.name}`}>
        <Check aria-hidden="true" />
      </Button>
    </form>
  )
}
