/**
 * Sales-manager reports (KAN-129; backend KAN-79). Sales manager only.
 *
 *   GET /api/manage/reports/revenue?from=YYYY-MM-DD&to=YYYY-MM-DD&bucket=day|week|month
 *
 * Money comes from the backend as decimal strings and is converted to numbers here.
 */
import { api } from '@/lib/api'

type Raw = Record<string, unknown>
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const num = (v: unknown) => Number(v ?? 0)

export type Bucket = 'day' | 'week' | 'month'

export interface ReportFigures {
  orderCount: number
  revenue: number
  refundTotal: number
  cost: number
  /** revenue - cost; negative is a loss. */
  profit: number
}

export interface ReportBucket extends ReportFigures {
  start: string
  end: string
}

export interface RevenueReport {
  from: string
  to: string
  bucket: Bucket
  totals: ReportFigures
  buckets: ReportBucket[]
}

function toFigures(raw: Raw): ReportFigures {
  return {
    orderCount: num(raw.order_count),
    revenue: num(raw.revenue),
    refundTotal: num(raw.refund_total),
    cost: num(raw.cost),
    profit: num(raw.profit),
  }
}

export async function getRevenueReport(from: string, to: string, bucket: Bucket): Promise<RevenueReport> {
  const raw = await api<Raw>(`/api/manage/reports/revenue?${new URLSearchParams({ from, to, bucket })}`)
  return {
    from: str(raw.from),
    to: str(raw.to),
    bucket: (str(raw.bucket) || bucket) as Bucket,
    totals: toFigures((raw.totals ?? {}) as Raw),
    buckets: Array.isArray(raw.buckets)
      ? (raw.buckets as Raw[]).map((b) => ({ ...toFigures(b), start: str(b.start), end: str(b.end) }))
      : [],
  }
}

/** Short x-axis label for a report bucket: "3 Dec" for days and weeks, "Dec 26" for months. */
export function bucketLabel(b: Pick<ReportBucket, 'start'>, bucket: Bucket): string {
  const d = new Date(`${b.start}T00:00:00`)
  if (bucket === 'month') return d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}
