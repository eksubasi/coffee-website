import { api, apiBlob, ApiError } from '@/lib/api'
import { digitsOnly } from '@/lib/card'
import type { CardInput } from '@/lib/card'

export type OrderStatus = 'processing' | 'in-transit' | 'delivered' | 'cancelled' | 'refunded'

export interface OrderItem {
  id: number
  productId: string
  productName: string
  quantity: number
  unitPrice: number
  /** 0 to 1 (0.2 = 20% off). `unitPrice` is already the discounted price the customer paid. */
  discountRate: number
  total: number
  /** How many of this item can still be sent back (0 unless delivered and within 30 days). */
  refundableQuantity: number
  refunds: RefundSummary[]
}

export type RefundStatus = 'requested' | 'approved' | 'rejected'

export const REFUND_LABEL: Record<RefundStatus, string> = {
  requested: 'Refund requested',
  approved: 'Refunded',
  rejected: 'Refund declined',
}

export interface RefundSummary {
  id: number
  status: RefundStatus
  quantity: number
  amount: number
}

export interface InvoiceSnapshot {
  number: string
  issued_at: string
  customer_name: string
  customer_email: string
  tax_id: string
  billing_address: string
  line_items: {
    product_id: number
    name: string
    model: string
    quantity: number
    unit_price: string
    discount_rate: string
    line_total: string
  }[]
  total: string
  currency: string
}

export interface Order {
  id: number
  status: OrderStatus
  address: string
  total: number
  items: OrderItem[]
  createdAt: string
  invoiceId: number | null
  invoicePdfUrl: string | null
  invoice: InvoiceSnapshot | null
  /** Last moment a refund can be requested (order date + 30 days), ISO string. */
  refundDeadline: string | null
}

interface ApiOrder {
  id: number
  status: OrderStatus
  address: string
  total_price: string
  created_at: string
  invoice_id?: number | null
  invoice_pdf_url?: string | null
  invoice?: InvoiceSnapshot | null
  refund_deadline?: string | null
  items: {
    id: number
    product: number
    product_name: string
    quantity: number
    unit_price: string
    discount_rate: string | number | null
    total_price: string
    refundable_quantity?: number
    refunds?: { id: number; status: RefundStatus; quantity: number; refund_amount: string }[]
  }[]
}

function toOrder(o: ApiOrder): Order {
  return {
    id: o.id,
    status: o.status,
    address: o.address,
    total: Number(o.total_price),
    createdAt: o.created_at,
    invoiceId: o.invoice_id ?? null,
    invoicePdfUrl: o.invoice_pdf_url ?? null,
    invoice: o.invoice ?? null,
    refundDeadline: o.refund_deadline ?? null,
    items: o.items.map((i) => ({
      id: i.id,
      productId: String(i.product),
      productName: i.product_name,
      quantity: i.quantity,
      unitPrice: Number(i.unit_price),
      discountRate: Number(i.discount_rate ?? 0),
      total: Number(i.total_price),
      refundableQuantity: i.refundable_quantity ?? 0,
      refunds: (i.refunds ?? []).map((r) => ({ id: r.id, status: r.status, quantity: r.quantity, amount: Number(r.refund_amount) })),
    })),
  }
}

export interface OrdersPage {
  count: number
  next: string | null
  orders: Order[]
}

export async function getOrders(page = 1): Promise<OrdersPage> {
  const data = await api<{ count: number; next: string | null; results: ApiOrder[] }>(`/api/orders?page=${page}`)
  return { count: data.count, next: data.next, orders: data.results.map(toOrder) }
}

export async function getOrder(id: string): Promise<Order> {
  return toOrder(await api<ApiOrder>(`/api/orders/${encodeURIComponent(id)}`))
}

/** Cancels one of the customer's own orders. Only works while it is still processing (KAN-65). */
export async function cancelOrder(id: number): Promise<Order> {
  return toOrder(await api<ApiOrder>(`/api/orders/${id}/cancel`, { method: 'POST' }))
}

/** Asks for a refund of `quantity` of one delivered item (KAN-81). The sales manager decides. */
export async function requestRefund(orderId: number, itemId: number, quantity: number, reason: string): Promise<void> {
  await api(`/api/orders/${orderId}/items/${itemId}/refund`, { method: 'POST', json: { quantity, reason: reason.trim() } })
}

export interface StockProblem {
  productName: string
  requested: number
  available: number
}

export class CheckoutProblem extends Error {
  problems: StockProblem[]

  constructor(message: string, problems: StockProblem[]) {
    super(message)
    this.name = 'CheckoutProblem'
    this.problems = problems
  }
}

/**
 * Pays with the mock bank, then turns the server cart into an order.
 * The card number and CVV are only sent to the payment endpoint and are not kept anywhere.
 */
export async function placeOrder(card: CardInput, address: string): Promise<Order> {
  const payment = await api<{ payment_token: string }>('/api/payments/mock', {
    method: 'POST',
    json: { card_number: digitsOnly(card.number), expiry: card.expiry, cvv: card.cvv, holder: card.holder.trim() },
  })
  try {
    const order = await api<ApiOrder>('/api/checkout', {
      method: 'POST',
      json: { payment_token: payment.payment_token, address },
    })
    return toOrder(order)
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      const body = e.data as { detail?: string; problems?: { product_name: string; requested: number; available: number }[] }
      throw new CheckoutProblem(
        body.detail ?? 'Not enough stock for some items.',
        (body.problems ?? []).map((p) => ({ productName: p.product_name, requested: p.requested, available: p.available })),
      )
    }
    throw e
  }
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  processing: 'Processing',
  'in-transit': 'In transit',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
}

/** Use the stored invoice number instead of generating one from the order. */
export function invoiceNumber(order: Pick<Order, 'invoice'>): string {
  return order.invoice?.number ?? 'Not issued'
}

export async function fetchInvoicePdf(invoiceId: number): Promise<Blob> {
  if (!Number.isInteger(invoiceId) || invoiceId < 1) {
    throw new Error('Invalid invoice ID.')
  }

  return apiBlob(`/api/invoices/${invoiceId}/pdf`)
}