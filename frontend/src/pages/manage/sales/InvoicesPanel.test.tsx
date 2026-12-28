import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as sales from '@/lib/manage-sales'
import type { ManagedInvoice } from '@/lib/manage-sales'
import { formatPrice } from '@/lib/utils'

import { InvoicesPanel } from './InvoicesPanel'

vi.mock('@/lib/manage-sales', async (orig) => ({
  ...(await orig<typeof import('@/lib/manage-sales')>()),
  listInvoicesBetween: vi.fn(),
  exportInvoicesPdf: vi.fn(),
  openPdf: vi.fn(),
}))

const invoice = (id: number, total: number): ManagedInvoice => ({ id, number: `BN-${id}`, customerName: 'Ada', customerEmail: 'ada@example.com', total, currency: 'TRY', issuedAt: '2026-12-10T10:00:00Z', orderId: id })
const { from, to } = sales.defaultRange()

afterEach(() => vi.clearAllMocks())

describe('invoices by date (Req 11)', () => {
  it('lists the last 30 days with the total', async () => {
    vi.mocked(sales.listInvoicesBetween).mockResolvedValue([invoice(1, 100), invoice(2, 250)])
    render(<InvoicesPanel />)
    const summary = await screen.findByText(/2 invoices/)
    expect(summary.textContent).toContain(formatPrice(350))
    expect(sales.listInvoicesBetween).toHaveBeenCalledWith(from, to)
  })

  it('exports the chosen range as one PDF', async () => {
    const pdf = new Blob(['%PDF'])
    vi.mocked(sales.listInvoicesBetween).mockResolvedValue([invoice(1, 100)])
    vi.mocked(sales.exportInvoicesPdf).mockResolvedValue(pdf)
    render(<InvoicesPanel />)
    await screen.findByText(/1 invoice ·/)
    await userEvent.click(screen.getByRole('button', { name: /Print \/ save all/ }))
    await waitFor(() => expect(sales.openPdf).toHaveBeenCalledWith(pdf, `invoices-${from}-to-${to}.pdf`))
  })

  it('has nothing to export when the range is empty', async () => {
    vi.mocked(sales.listInvoicesBetween).mockResolvedValue([])
    render(<InvoicesPanel />)
    expect(await screen.findByText('No invoices in this range')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Print \/ save all/ })).toBeDisabled()
  })

  it('does not ask the server when "From" is after "To"', async () => {
    vi.mocked(sales.listInvoicesBetween).mockResolvedValue([])
    render(<InvoicesPanel />)
    await screen.findByText('No invoices in this range')
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2099-01-01' } })
    expect(await screen.findByText(/must be on or before/)).toBeInTheDocument()
    expect(sales.listInvoicesBetween).toHaveBeenCalledTimes(1)
  })
})
