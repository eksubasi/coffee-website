/**
 * Sales-manager API (KAN-80 UI; backends KAN-76, KAN-78, KAN-79, KAN-82). Sales manager only.
 *
 *   GET    /api/manage/pricing                       every product with price, discounted_price, discount_rate
 *   PATCH  /api/manage/products/{id}/price           {"price": "549.00"}
 *   GET    /api/manage/discounts[?active=true]       campaigns, newest first
 *   POST   /api/manage/discounts                     {"product_ids": [..], "rate": "0.20", "starts_at"?, "ends_at"}
 *   DELETE /api/manage/discounts/{id}                stop a campaign
 *   GET    /api/manage/invoices?from=&to=            invoices issued in the range (paginated, 24 a page)
 *   GET    /api/manage/invoices/export.pdf?from=&to= every invoice in the range as one PDF
 *   GET    /api/manage/reports/revenue?from=&to=&bucket=day|week|month
 *   GET    /api/manage/refunds[?status=...]          PATCH /api/manage/refunds/{id}
 */
import { api, apiBlob } from '@/lib/api'

type Raw = Record<string, unknown>
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const num = (v: unknown) => Number(v ?? 0)
const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))

// --- prices ----------------------------------------------------------------------------------------

export interface PricedProduct {
  id: number
  name: string
  model: string
  categoryName: string
  stock: number
  price: number
  /** What customers pay now; equals price when no discount runs. */
  discountedPrice: number
  /** 0.2 = 20% off, or null without a running discount. */
  discountRate: number | null
}

function toPriced(raw: Raw): PricedProduct {
  const price = num(raw.price)
  const rate = numOrNull(raw.discount_rate)
  return {
    id: num(raw.id),
    name: str(raw.name),
    model: str(raw.model),
    categoryName: str(raw.category_name),
    stock: num(raw.quantity_in_stock),
    price,
    discountedPrice: numOrNull(raw.discounted_price) ?? price,
    discountRate: rate && rate > 0 ? rate : null,
  }
}

export async function listPricing(): Promise<PricedProduct[]> {
  return (await api<Raw[]>('/api/manage/pricing')).map(toPriced)
}

export async function setPrice(productId: number, price: number): Promise<PricedProduct> {
  return toPriced(
    await api<Raw>(`/api/manage/products/${productId}/price`, { method: 'PATCH', json: { price: price.toFixed(2) } }),
  )
}

// --- discounts -------------------------------------------------------------------------------------

export interface Discount {
  id: number
  rate: number
  startsAt: string
  endsAt: string
  isActive: boolean
  createdBy: string | null
  products: PricedProduct[]
}

function toDiscount(raw: Raw): Discount {
  return {
    id: num(raw.id),
    rate: num(raw.rate),
    startsAt: str(raw.starts_at),
    endsAt: str(raw.ends_at),
    isActive: raw.is_active === true,
    createdBy: raw.created_by ? str(raw.created_by) : null,
    products: Array.isArray(raw.products) ? (raw.products as Raw[]).map(toPriced) : [],
  }
}

export async function listDiscounts(): Promise<Discount[]> {
  return (await api<Raw[]>('/api/manage/discounts')).map(toDiscount)
}

export interface NewDiscount {
  productIds: number[]
  /** Percent, 1–99. */
  percent: number
  /** ISO date-times; startsAt empty means "now". */
  startsAt?: string
  endsAt: string
}

export async function createDiscount(d: NewDiscount): Promise<Discount> {
  const json: Raw = {
    product_ids: d.productIds,
    rate: (d.percent / 100).toFixed(4),
    ends_at: d.endsAt,
  }
  if (d.startsAt) json.starts_at = d.startsAt
  return toDiscount(await api<Raw>('/api/manage/discounts', { method: 'POST', json }))
}

export async function stopDiscount(id: number): Promise<void> {
  await api<void>(`/api/manage/discounts/${id}`, { method: 'DELETE' })
}

// --- invoices by date --------------------------------------------------------------------------------

export interface ManagedInvoice {
  id: number
  number: string
  customerName: string
  customerEmail: string
  total: number
  currency: string
  issuedAt: string
  orderId: number
}

function toInvoice(raw: Raw): ManagedInvoice {
  return {
    id: num(raw.id),
    number: str(raw.number),
    customerName: str(raw.customer_name),
    customerEmail: str(raw.customer_email),
    total: num(raw.total),
    currency: str(raw.currency) || 'TRY',
    issuedAt: str(raw.issued_at),
    orderId: num(raw.order_id),
  }
}

/** Every invoice issued between two days (YYYY-MM-DD, both included), following all pages. */
export async function listInvoicesBetween(from: string, to: string): Promise<ManagedInvoice[]> {
  const rows: ManagedInvoice[] = []
  for (let page = 1; page <= 100; page++) {
    const query = new URLSearchParams({ from, to, page: String(page) })
    const data = await api<{ next: string | null; results: Raw[] }>(`/api/manage/invoices?${query}`)
    rows.push(...data.results.map(toInvoice))
    if (!data.next) break
  }
  return rows
}

/** One PDF with every invoice in the range, for printing or saving. */
export function exportInvoicesPdf(from: string, to: string): Promise<Blob> {
  return apiBlob(`/api/manage/invoices/export.pdf?${new URLSearchParams({ from, to })}`)
}

// --- revenue and profit --------------------------------------------------------------------------------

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

// --- refunds (Req 16) ---------------------------------------------------------------------------------

export type RefundStatus = 'requested' | 'approved' | 'rejected'

export interface ManagedRefund {
  id: number
  orderId: number
  productName: string
  quantity: number
  unitPrice: number
  discountRate: number | null
  refundAmount: number
  status: RefundStatus
  reason: string
  createdAt: string
  orderCreatedAt: string
  customerEmail: string
  decidedAt: string | null
  decidedBy: string | null
  decisionNote: string
  refundReference: string
  refundedToLast4: string
}

function toRefund(raw: Raw): ManagedRefund {
  return {
    id: num(raw.id),
    orderId: num(raw.order_id),
    productName: str(raw.product_name),
    quantity: num(raw.quantity),
    unitPrice: num(raw.unit_price),
    discountRate: numOrNull(raw.discount_rate) || null,
    refundAmount: num(raw.refund_amount),
    status: (str(raw.status) || 'requested') as RefundStatus,
    reason: str(raw.reason),
    createdAt: str(raw.created_at),
    orderCreatedAt: str(raw.order_created_at),
    customerEmail: str(raw.customer_email),
    decidedAt: raw.decided_at ? str(raw.decided_at) : null,
    decidedBy: raw.decided_by ? str(raw.decided_by) : null,
    decisionNote: str(raw.decision_note),
    refundReference: str(raw.refund_reference),
    refundedToLast4: str(raw.refunded_to_last4),
  }
}

export async function listRefunds(status: RefundStatus): Promise<ManagedRefund[]> {
  return (await api<Raw[]>(`/api/manage/refunds?status=${status}`)).map(toRefund)
}

/** Approving needs the product back in the store (Req 16): the backend checks `received`. */
export async function decideRefund(
  id: number,
  decision: 'approve' | 'reject',
  note: string,
): Promise<ManagedRefund> {
  const json = decision === 'approve' ? { decision, received: true, note } : { decision, note }
  return toRefund(await api<Raw>(`/api/manage/refunds/${id}`, { method: 'PATCH', json }))
}

// --- shared helpers --------------------------------------------------------------------------------------

/** Local calendar day as YYYY-MM-DD (for date inputs and the report/invoice ranges). */
export function isoDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export interface DateRange {
  from: string
  to: string
}

/** The last 30 days, today included. */
export function defaultRange(): DateRange {
  return { from: daysAgo(29), to: isoDay(new Date()) }
}

export function daysAgo(days: number, from = new Date()): string {
  const d = new Date(from)
  d.setDate(d.getDate() - days)
  return isoDay(d)
}

/** Opens a PDF blob in a new tab (browser's own print / save), or downloads it if pop-ups are blocked. */
export function openPdf(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const tab = window.open(url, '_blank', 'noopener')
  if (!tab) {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
