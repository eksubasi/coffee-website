import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as orders from '@/lib/orders'
import type { Order } from '@/lib/orders'
import { OrdersPage } from '@/pages/OrdersPage'

vi.mock('@/lib/orders', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/orders')>()), getOrders: vi.fn() }))

const order = (id: number, quantities: number[]): Order => ({
  id,
  status: 'processing',
  address: 'Somewhere 1',
  total: 100,
  createdAt: '2026-11-20T10:00:00Z',
  invoiceId: null,
  invoicePdfUrl: null,
  invoice: null,
  refundDeadline: null,
  items: quantities.map((quantity, i) => ({ id: i, productId: String(i), productName: 'Beans', quantity, unitPrice: 50, discountRate: 0, total: 50 * quantity, refundableQuantity: 0, refunds: [] })),
})

afterEach(() => vi.clearAllMocks())

describe('order history item count (KAN-127)', () => {
  it('says "1 item", not "1 items"', async () => {
    vi.mocked(orders.getOrders).mockResolvedValue({ count: 2, next: null, orders: [order(2, [1]), order(1, [2, 1])] })
    render(
      <MemoryRouter>
        <OrdersPage />
      </MemoryRouter>,
    )
    const rows = await screen.findAllByTestId('order-row')
    expect(rows[0]).toHaveTextContent(/· 1 item(?!s)/)
    expect(rows[1]).toHaveTextContent(/· 3 items/)
  })
})
