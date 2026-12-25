import { useId, useState } from 'react'

import { ErrorState } from '@/components/ErrorState'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { errorMessage } from '@/lib/api'
import { getRevenueReport, type Bucket } from '@/lib/manage-reports'
import { defaultRange, type DateRange } from '@/lib/manage-sales'
import { useAsync } from '@/lib/use-async'
import { cn, formatPrice } from '@/lib/utils'

import { DateRangeFields } from './DateRangeFields'
import { RevenueChart } from './RevenueChart'

const BUCKETS: { value: Bucket; label: string }[] = [
  { value: 'day', label: 'Daily' },
  { value: 'week', label: 'Weekly' },
  { value: 'month', label: 'Monthly' },
]

/** Daily buckets are capped at a year by the backend; pick a sensible bucket for long ranges. */
function suggestedBucket(range: DateRange): Bucket {
  const days = (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000
  return days > 180 ? 'month' : days > 45 ? 'week' : 'day'
}

/**
 * Revenue and profit/loss between two dates (Req 11, backend KAN-79). Products without a cost
 * count 50% of their sale price as cost; approved refunds are subtracted from revenue.
 */
export function RevenuePanel() {
  const bucketId = useId()
  const [range, setRange] = useState<DateRange>(defaultRange)
  const [bucket, setBucket] = useState<Bucket>('day')
  const valid = range.from <= range.to
  const report = useAsync(
    () => (valid ? getRevenueReport(range.from, range.to, bucket) : Promise.resolve(undefined)),
    [range.from, range.to, bucket, valid],
  )
  const totals = report.data?.totals

  function changeRange(next: DateRange) {
    setRange(next)
    setBucket(suggestedBucket(next))
  }

  return (
    <div className="space-y-6">
      <DateRangeFields value={range} onChange={changeRange}>
        <div className="space-y-1.5">
          <Label htmlFor={bucketId}>Group by</Label>
          <select
            id={bucketId}
            value={bucket}
            onChange={(e) => setBucket(e.target.value as Bucket)}
            className="h-9 rounded-md border bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {BUCKETS.map((b) => (
              <option key={b.value} value={b.value}>
                {b.label}
              </option>
            ))}
          </select>
        </div>
      </DateRangeFields>

      {report.error ? (
        <ErrorState
          // KAN-129: the backend's message (built by describeError) for 4xx, friendly text for 5xx/network.
          message={errorMessage(report.error, "We couldn't load the report.")}
          onRetry={report.reload}
        />
      ) : report.loading || !report.data || !totals ? (
        <div className="space-y-4" aria-label="Loading report">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="revenue-totals">
            <Stat label="Revenue" value={formatPrice(totals.revenue)} hint="After refunds" />
            <Stat label="Cost" value={formatPrice(totals.cost)} hint="50% of price if no cost set" />
            <Stat
              label={totals.profit < 0 ? 'Loss' : 'Profit'}
              value={formatPrice(totals.profit)}
              tone={totals.profit < 0 ? 'loss' : 'profit'}
            />
            <Stat label="Refunds" value={formatPrice(totals.refundTotal)} />
            <Stat label="Orders" value={String(totals.orderCount)} />
          </dl>

          <section className="rounded-xl border bg-card p-4" aria-label="Revenue and profit chart">
            <RevenueChart buckets={report.data.buckets} bucket={report.data.bucket} />
          </section>

          <details className="rounded-xl border bg-card">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Show the numbers as a table</summary>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Revenue, cost and profit per period</caption>
                <thead className="border-y bg-muted/60 text-muted-foreground">
                  <tr>
                    {['Period', 'Orders', 'Revenue', 'Refunds', 'Cost', 'Profit'].map((h, i) => (
                      <th key={h} scope="col" className={cn('px-4 py-2 font-medium', i === 0 ? 'text-left' : 'text-right')}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y tabular-nums">
                  {report.data.buckets.map((b) => (
                    <tr key={b.start}>
                      <th scope="row" className="px-4 py-2 text-left font-normal">
                        {b.start === b.end ? b.start : `${b.start} – ${b.end}`}
                      </th>
                      <td className="px-4 py-2 text-right">{b.orderCount}</td>
                      <td className="px-4 py-2 text-right">{formatPrice(b.revenue)}</td>
                      <td className="px-4 py-2 text-right">{formatPrice(b.refundTotal)}</td>
                      <td className="px-4 py-2 text-right">{formatPrice(b.cost)}</td>
                      <td className={cn('px-4 py-2 text-right', b.profit < 0 && 'text-destructive')}>{formatPrice(b.profit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  )
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'profit' | 'loss' }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={cn('mt-1 text-xl font-semibold tabular-nums', tone === 'profit' && 'text-success', tone === 'loss' && 'text-destructive')}>
        {value}
      </dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  )
}
