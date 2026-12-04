/**
 * Product-manager API for deliveries, order status and comment moderation (KAN-60 / KAN-61).
 *
 *   GET   /api/deliveries[?is_completed=true|false]   paginated (24 per page)
 *   PATCH /api/deliveries/{id}/complete              order becomes "delivered" when all its deliveries are done
 *   PATCH /api/orders/{id}/status  {"status": ...}   forward only: processing -> in-transit -> delivered (409 otherwise)
 *   GET   /api/manage/comments/[?status=pending|approved|rejected]   paginated, oldest first
 *   PATCH /api/manage/comments/{id}/approve/  and  /reject/
 *   GET   /api/invoices/{id}/pdf                     managers may download any invoice
 */
import { api } from '@/lib/api'
import { fetchInvoicePdf } from '@/lib/orders'

type Raw = Record<string, unknown>
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const num = (v: unknown) => Number(v ?? 0)

interface Page {
  next: string | null
  results: Raw[]
}

/**
 * Loads every page of a paginated list. We ask for ?page=N ourselves instead of following the
 * absolute `next` URL, which can point at the backend's own host instead of our /api proxy.
 */
async function fetchAll(path: string, params: Record<string, string> = {}): Promise<Raw[]> {
  const rows: Raw[] = []
  for (let page = 1; page <= 100; page++) {
    const query = new URLSearchParams({ ...params, page: String(page) })
    const data = await api<Page>(`${path}?${query}`)
    rows.push(...data.results)
    if (!data.next) break
  }
  return rows
}

// --- deliveries and order status (KAN-60) --------------------------------------------------------

export type ManagedOrderStatus = 'processing' | 'in-transit' | 'delivered' | 'cancelled' | 'refunded'

export const ORDER_STATUS_LABEL: Record<ManagedOrderStatus, string> = {
  processing: 'Processing',
  'in-transit': 'In transit',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
}

/** Where an order may go next (mirrors ALLOWED_TRANSITIONS in orders/services.py). */
export const NEXT_STATUSES: Record<ManagedOrderStatus, ManagedOrderStatus[]> = {
  processing: ['in-transit', 'delivered'],
  'in-transit': ['delivered'],
  delivered: [],
  cancelled: [],
  refunded: [],
}

export interface Delivery {
  id: number
  orderId: number
  orderStatus: ManagedOrderStatus
  orderedAt: string
  customerId: number
  customerEmail: string
  productId: number
  productName: string
  quantity: number
  totalPrice: number
  address: string
  isCompleted: boolean
  completedAt: string | null
  invoiceId: number | null
  invoiceNumber: string | null
}

function toDelivery(raw: Raw): Delivery {
  return {
    id: num(raw.id),
    orderId: num(raw.order_id),
    orderStatus: (str(raw.order_status) || 'processing') as ManagedOrderStatus,
    orderedAt: str(raw.ordered_at),
    customerId: num(raw.customer),
    customerEmail: str(raw.customer_email),
    productId: num(raw.product),
    productName: str(raw.product_name),
    quantity: num(raw.quantity),
    totalPrice: num(raw.total_price),
    address: str(raw.delivery_address),
    isCompleted: raw.is_completed === true,
    completedAt: raw.completed_at ? str(raw.completed_at) : null,
    invoiceId: raw.invoice_id === null || raw.invoice_id === undefined ? null : num(raw.invoice_id),
    invoiceNumber: raw.invoice_number ? str(raw.invoice_number) : null,
  }
}

export async function listDeliveries(filter: 'pending' | 'completed' | 'all' = 'all'): Promise<Delivery[]> {
  const params: Record<string, string> =
    filter === 'all' ? {} : { is_completed: filter === 'completed' ? 'true' : 'false' }
  return (await fetchAll('/api/deliveries', params)).map(toDelivery)
}

export async function completeDelivery(id: number): Promise<Delivery> {
  return toDelivery(await api<Raw>(`/api/deliveries/${id}/complete`, { method: 'PATCH' }))
}

/** Throws ApiError 409 for a move the backend doesn't allow (e.g. delivered -> processing). */
export async function setOrderStatus(orderId: number, status: ManagedOrderStatus): Promise<void> {
  await api<Raw>(`/api/orders/${orderId}/status`, { method: 'PATCH', json: { status } })
}

// --- comment moderation (KAN-61) -----------------------------------------------------------------

export type CommentStatus = 'pending' | 'approved' | 'rejected'

export interface ModeratedComment {
  id: number
  productId: number
  productName: string
  customerEmail: string
  text: string
  status: CommentStatus
  createdAt: string
  reviewedByEmail: string | null
  reviewedAt: string | null
}

function toComment(raw: Raw): ModeratedComment {
  return {
    id: num(raw.id),
    productId: num(raw.product),
    productName: str(raw.product_name),
    customerEmail: str(raw.customer_email),
    text: str(raw.text),
    status: (str(raw.status) || 'pending') as CommentStatus,
    createdAt: str(raw.created_at),
    reviewedByEmail: raw.reviewed_by_email ? str(raw.reviewed_by_email) : null,
    reviewedAt: raw.reviewed_at ? str(raw.reviewed_at) : null,
  }
}

export async function listComments(status: CommentStatus): Promise<ModeratedComment[]> {
  return (await fetchAll('/api/manage/comments/', { status })).map(toComment)
}

export async function reviewComment(id: number, decision: 'approve' | 'reject'): Promise<ModeratedComment> {
  return toComment(await api<Raw>(`/api/manage/comments/${id}/${decision}/`, { method: 'PATCH' }))
}

// --- invoices ------------------------------------------------------------------------------------

/** Downloads an invoice PDF (same approach as the customer's invoice in components/Invoice.tsx). */
export async function downloadInvoicePdf(invoiceId: number, invoiceNumber: string): Promise<void> {
  const blob = await fetchInvoicePdf(invoiceId)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${invoiceNumber || 'invoice'}.pdf`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Formats an ISO date-time for tables, e.g. "27 Nov 2026, 10:03". */
export function formatDateTime(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
