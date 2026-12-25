import { useState } from 'react'

import { bucketLabel, type Bucket, type ReportBucket } from '@/lib/manage-reports'
import { formatPrice } from '@/lib/utils'

const W = 720
const H = 260
const PAD = { top: 16, right: 12, bottom: 32, left: 64 }

/** Rounds a max value up to a "nice" axis top: 1, 2, 2.5 or 5 x a power of ten. */
function niceCeil(value: number): number {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  return ([1, 2, 2.5, 5, 10].find((m) => m * power >= value) ?? 10) * power
}

function compact(value: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}

/**
 * Revenue bars with a profit line, drawn as plain SVG (no chart library needed). Negative
 * profit dips below the zero line. The same numbers are in the table under the chart.
 */
export function RevenueChart({ buckets, bucket }: { buckets: ReportBucket[]; bucket: Bucket }) {
  const [hover, setHover] = useState<number>()

  if (buckets.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">No data for this range.</p>

  const maxValue = niceCeil(Math.max(...buckets.map((b) => Math.max(b.revenue, b.profit, 0))))
  const minValue = Math.min(0, ...buckets.map((b) => b.profit))
  const bottom = minValue < 0 ? -niceCeil(-minValue) : 0
  const plotW = W - PAD.left - PAD.right
  const plotH = H - PAD.top - PAD.bottom
  const y = (v: number) => PAD.top + ((maxValue - v) / (maxValue - bottom)) * plotH
  const slot = plotW / buckets.length
  const barW = Math.max(2, Math.min(36, slot * 0.6))
  const x = (i: number) => PAD.left + slot * i + slot / 2
  const ticks = [bottom, ...Array.from({ length: 4 }, (_, i) => bottom + ((maxValue - bottom) * (i + 1)) / 4)]
  const labelEvery = Math.ceil(buckets.length / 10)
  const profitPath = buckets.map((b, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(b.profit).toFixed(1)}`).join(' ')
  const totalRevenue = buckets.reduce((s, b) => s + b.revenue, 0)
  const totalProfit = buckets.reduce((s, b) => s + b.profit, 0)
  const active = hover !== undefined ? buckets[hover] : undefined

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-4" aria-hidden="true">
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-3 rounded-sm bg-accent" /> Revenue
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-primary" /> Profit
          </span>
        </div>
        <p className="tabular-nums text-muted-foreground" aria-live="polite">
          {active
            ? `${active.start === active.end ? active.start : `${active.start} – ${active.end}`}: revenue ${formatPrice(active.revenue)}, profit ${formatPrice(active.profit)}, ${active.orderCount} orders`
            : 'Hover a bar for details'}
        </p>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-label={`Revenue and profit per ${bucket}: ${formatPrice(totalRevenue)} revenue and ${formatPrice(totalProfit)} profit in total.`}
        onMouseLeave={() => setHover(undefined)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'stroke-foreground/40' : 'stroke-border'} strokeWidth={1} />
            <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px]">
              ₺{compact(t)}
            </text>
          </g>
        ))}

        {buckets.map((b, i) => (
          <g key={b.start} onMouseEnter={() => setHover(i)}>
            {/* Wide invisible hit area so thin bars are easy to hover. */}
            <rect x={x(i) - slot / 2} y={PAD.top} width={slot} height={plotH} fill="transparent" />
            <rect
              x={x(i) - barW / 2}
              y={y(Math.max(b.revenue, 0))}
              width={barW}
              height={Math.max(0, y(0) - y(Math.max(b.revenue, 0)))}
              rx={2}
              className={hover === i ? 'fill-accent-strong' : 'fill-accent'}
            />
            {i % labelEvery === 0 && (
              <text x={x(i)} y={H - PAD.bottom + 18} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                {bucketLabel(b, bucket)}
              </text>
            )}
          </g>
        ))}

        <path d={profitPath} fill="none" className="stroke-primary" strokeWidth={2} strokeLinejoin="round" pointerEvents="none" />
        {buckets.map((b, i) => (
          <circle key={b.start} cx={x(i)} cy={y(b.profit)} r={hover === i ? 4 : 2.5} className={b.profit < 0 ? 'fill-destructive' : 'fill-primary'} pointerEvents="none" />
        ))}
      </svg>
    </div>
  )
}
