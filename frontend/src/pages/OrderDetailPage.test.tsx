import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as orders from '@/lib/orders'
import type { Order, OrderItem } from '@/lib/orders'
import { OrderDetailPage } from '@/pages/OrderDetailPage'
import { useToasts } from '@/lib/toast'

vi.mock('@/lib/orders', async (orig) => ({ ...(await orig<typeof import('@/lib/orders')>()), getOrder: vi.fn(), requestRefund: vi.fn() }))

const item = (over: Partial<OrderItem> = {}): OrderItem => ({
  id: 11,
  productId: '3',
  productName: 'Brazil',
  quantity: 2,
  unitPrice: 400,
  discountRate: 0,
  total: 800,
  refundableQuantity: 0,
  refunds: [],
  ...over,
})

const order = (over: Partial<Order> = {}, items: OrderItem[] = [item()]): Order => ({
  id: 7,
  status: 'delivered',
  address: 'Somewhere 1',
  total: 800,
  createdAt: '2026-11-20T10:00:00Z',
  invoiceId: null,
  invoicePdfUrl: null,
  invoice: null,
  refundDeadline: '2026-12-20T10:00:00Z',
  items,
  ...over,
})

function renderPage(o: Order) {
  vi.mocked(orders.getOrder).mockResolvedValue(o)
  return render(
    <MemoryRouter initialEntries={['/orders/7']}>
      <Routes>
        <Route path="/orders/:id" element={<OrderDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.clearAllMocks()
  useToasts.setState({ toasts: [] })
})

describe('refund request on the order page (KAN-83)', () => {
  it('shows "Request refund" only for items that can still be refunded', async () => {
    renderPage(order({}, [item({ id: 1, refundableQuantity: 2 }), item({ id: 2, productName: 'Mug', refundableQuantity: 0 })]))
    await screen.findAllByTestId('order-item')
    expect(screen.getAllByTestId('request-refund')).toHaveLength(1)
  })

  it('has no refund button on an order that is not delivered', async () => {
    renderPage(order({ status: 'in-transit' }, [item({ refundableQuantity: 0 })]))
    await screen.findAllByTestId('order-item')
    expect(screen.queryByTestId('request-refund')).not.toBeInTheDocument()
    expect(screen.queryByTestId('refund-deadline')).not.toBeInTheDocument()
  })

  it('tells a delivered order\'s customer until when a refund can be requested', async () => {
    renderPage(order())
    expect(await screen.findByTestId('refund-deadline')).toHaveTextContent('20 December 2026')
  })

  it('shows what happened to earlier refund requests', async () => {
    renderPage(
      order({}, [
        item({
          refundableQuantity: 0,
          refunds: [
            { id: 1, status: 'requested', quantity: 1, amount: 400 },
            { id: 2, status: 'approved', quantity: 1, amount: 400 },
            { id: 3, status: 'rejected', quantity: 1, amount: 400 },
          ],
        }),
      ]),
    )
    const chips = await screen.findAllByTestId('refund-status')
    expect(chips.map((c) => c.textContent?.split(':')[0])).toEqual(['Refund requested', 'Refunded', 'Refund declined'])
    // everything was already asked for, so there is nothing left to request
    expect(screen.queryByTestId('request-refund')).not.toBeInTheDocument()
  })

  it('sends the chosen quantity and reason, then reloads the order', async () => {
    vi.mocked(orders.requestRefund).mockResolvedValue()
    renderPage(order({}, [item({ refundableQuantity: 2 })]))
    await userEvent.click(await screen.findByTestId('request-refund'))
    await userEvent.click(screen.getByRole('button', { name: 'Decrease refund quantity' }))
    await userEvent.type(screen.getByLabelText(/Reason/), 'Too bitter')
    expect(screen.getByTestId('refund-amount')).toHaveTextContent('400')
    await userEvent.click(screen.getByTestId('refund-submit'))
    await waitFor(() => expect(orders.requestRefund).toHaveBeenCalledWith(7, 11, 1, 'Too bitter'))
    await waitFor(() => expect(orders.getOrder).toHaveBeenCalledTimes(2))
  })

  it('shows the server\'s reason when the request is refused and keeps the dialog open', async () => {
    const { ApiError } = await import('@/lib/api')
    vi.mocked(orders.requestRefund).mockRejectedValue(new ApiError('Bad request', 400, { detail: 'The 30-day refund period for this order ended on 2026-12-20.' }))
    renderPage(order({}, [item({ refundableQuantity: 1, quantity: 1 })]))
    await userEvent.click(await screen.findByTestId('request-refund'))
    await userEvent.click(screen.getByTestId('refund-submit'))
    await waitFor(() => expect(useToasts.getState().toasts.some((t) => t.message.includes('30-day refund period'))).toBe(true))
    expect(screen.getByTestId('refund-form')).toBeInTheDocument()
  })
})

describe('discounts on the order page (KAN-90)', () => {
  it('marks a discounted item with its percentage', async () => {
    renderPage(order({}, [item({ discountRate: 0.2 })]))
    expect(await screen.findByTestId('item-discount')).toHaveTextContent('−20%')
  })

  it('shows no badge for a full-price item', async () => {
    renderPage(order())
    await screen.findByTestId('order-item')
    expect(screen.queryByTestId('item-discount')).not.toBeInTheDocument()
  })
})
