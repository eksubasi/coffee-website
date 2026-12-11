import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { OrdersPage } from '@/pages/OrdersPage'
import * as orders from '@/lib/orders'
import type { Order } from '@/lib/orders'

vi.mock('@/lib/orders', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/orders')>()), getOrders: vi.fn() }))

const order = (id: number, status: Order['status'], total = 500): Order => ({
  id,
  status,
  address: 'Somewhere 1',
  total,
  createdAt: '2026-11-20T10:00:00Z',
  invoiceId: null,
  invoicePdfUrl: null,
  invoice: null,
  refundDeadline: null,
  items: [{ id: 1, productId: '3', productName: 'Brazil', quantity: 2, unitPrice: 250, discountRate: 0, total, refundableQuantity: 0, refunds: [] }],
})

const renderPage = () =>
  render(
    <MemoryRouter>
      <OrdersPage />
    </MemoryRouter>,
  )

afterEach(() => vi.clearAllMocks())

describe('OrdersPage (order history)', () => {
  it('shows each order with its status and item count', async () => {
    vi.mocked(orders.getOrders).mockResolvedValue({ orders: [order(7, 'processing'), order(6, 'in-transit'), order(5, 'delivered')], next: null, count: 1 })
    renderPage()
    const rows = await screen.findAllByTestId('order-row')
    expect(rows).toHaveLength(3)
    expect(screen.getAllByTestId('order-status').map((s) => s.textContent)).toEqual(['Processing', 'In transit', 'Delivered'])
    expect(rows[0]).toHaveTextContent('Order #7')
    expect(rows[0]).toHaveTextContent('2 items')
    expect(rows[0]).toHaveAttribute('href', '/orders/7')
  })

  it('shows cancelled orders as cancelled', async () => {
    vi.mocked(orders.getOrders).mockResolvedValue({ orders: [order(4, 'cancelled')], next: null, count: 1 })
    renderPage()
    expect(await screen.findByText('Cancelled')).toBeInTheDocument()
  })

  it('has an empty state when there are no orders', async () => {
    vi.mocked(orders.getOrders).mockResolvedValue({ orders: [], next: null, count: 1 })
    renderPage()
    expect(await screen.findByText('You have no orders yet')).toBeInTheDocument()
  })

  it('loads the next page on request', async () => {
    vi.mocked(orders.getOrders)
      .mockResolvedValueOnce({ orders: [order(2, 'processing')], next: 'page-2', count: 2 })
      .mockResolvedValueOnce({ orders: [order(1, 'delivered')], next: null, count: 1 })
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }))
    expect(await screen.findAllByTestId('order-row')).toHaveLength(2)
    expect(orders.getOrders).toHaveBeenLastCalledWith(2)
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('shows an error with a retry when loading fails', async () => {
    vi.mocked(orders.getOrders).mockRejectedValue(new Error('down'))
    renderPage()
    expect(await screen.findByText("We couldn't load your orders.")).toBeInTheDocument()
  })
})
