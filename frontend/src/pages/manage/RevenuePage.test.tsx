import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, SERVER_ERROR_MESSAGE } from '@/lib/api'
import * as reports from '@/lib/manage-reports'
import type { RevenueReport } from '@/lib/manage-reports'
import { daysAgo, isoDay } from '@/lib/manage-sales'
import { RevenuePage } from '@/pages/manage/RevenuePage'

vi.mock('@/lib/manage-reports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/manage-reports')>()),
  getRevenueReport: vi.fn(),
}))

const report = (overrides: Partial<RevenueReport['totals']> = {}): RevenueReport => ({
  from: '2026-12-01',
  to: '2026-12-02',
  bucket: 'day',
  totals: { orderCount: 3, revenue: 1200, refundTotal: 100, cost: 500, profit: 700, ...overrides },
  buckets: [
    { start: '2026-12-01', end: '2026-12-01', orderCount: 2, revenue: 800, refundTotal: 0, cost: 300, profit: 500 },
    { start: '2026-12-02', end: '2026-12-02', orderCount: 1, revenue: 400, refundTotal: 100, cost: 200, profit: 200 },
  ],
})

const renderPage = () =>
  render(
    <MemoryRouter>
      <RevenuePage />
    </MemoryRouter>,
  )

afterEach(() => vi.clearAllMocks())

describe('RevenuePage (KAN-129)', () => {
  it('loads the last 30 days by day and shows the totals and chart', async () => {
    vi.mocked(reports.getRevenueReport).mockResolvedValue(report())
    renderPage()

    expect(screen.getByRole('heading', { name: 'Revenue & profit' })).toBeInTheDocument()
    const totals = await screen.findByTestId('revenue-totals')
    expect(reports.getRevenueReport).toHaveBeenCalledWith(daysAgo(29), isoDay(new Date()), 'day')
    for (const label of ['Revenue', 'Cost', 'Profit', 'Refunds', 'Orders']) {
      expect(within(totals).getByText(label)).toBeInTheDocument()
    }
    expect(within(totals).getByText('3')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /revenue and profit per day/i })).toBeInTheDocument()
  })

  it('shows a loss when profit is negative', async () => {
    vi.mocked(reports.getRevenueReport).mockResolvedValue(report({ profit: -50 }))
    renderPage()
    const totals = await screen.findByTestId('revenue-totals')
    expect(within(totals).getByText('Loss')).toBeInTheDocument()
  })

  it('reloads with the chosen bucket', async () => {
    vi.mocked(reports.getRevenueReport).mockResolvedValue(report())
    renderPage()
    await screen.findByTestId('revenue-totals')

    await userEvent.selectOptions(screen.getByLabelText('Group by'), 'month')
    await waitFor(() => expect(reports.getRevenueReport).toHaveBeenLastCalledWith(daysAgo(29), isoDay(new Date()), 'month'))
  })

  it('shows the backend message for a bad request', async () => {
    vi.mocked(reports.getRevenueReport).mockRejectedValue(new ApiError('bucket: At most 366 buckets.', 400, { bucket: ['At most 366 buckets.'] }))
    renderPage()
    expect(await screen.findByText('bucket: At most 366 buckets.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('shows a friendly message for server errors', async () => {
    vi.mocked(reports.getRevenueReport).mockRejectedValue(new ApiError('internal', 500))
    renderPage()
    expect(await screen.findByText(SERVER_ERROR_MESSAGE)).toBeInTheDocument()
  })
})
