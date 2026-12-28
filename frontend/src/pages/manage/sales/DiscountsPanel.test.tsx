import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api'
import * as sales from '@/lib/manage-sales'
import type { Discount, PricedProduct } from '@/lib/manage-sales'
import { formatPrice } from '@/lib/utils'

import { DiscountsPanel } from './DiscountsPanel'

vi.mock('@/lib/manage-sales', async (orig) => ({
  ...(await orig<typeof import('@/lib/manage-sales')>()),
  listPricing: vi.fn(),
  listDiscounts: vi.fn(),
  createDiscount: vi.fn(),
  stopDiscount: vi.fn(),
}))

const product = (id: number, name: string, price: number): PricedProduct => ({ id, name, model: 'M', categoryName: 'Coffee', stock: 5, price, discountedPrice: price, discountRate: null })
const campaign: Discount = { id: 3, rate: 0.25, startsAt: '2026-12-01T00:00:00Z', endsAt: '2099-01-01T00:00:00Z', isActive: true, createdBy: null, products: [product(1, 'Kenya', 499.9)] }

beforeEach(() => {
  vi.mocked(sales.listPricing).mockResolvedValue([product(1, 'Kenya', 499.9), product(2, 'Brazil', 300)])
  vi.mocked(sales.listDiscounts).mockResolvedValue([])
})
afterEach(() => vi.clearAllMocks())

const create = () => userEvent.click(screen.getByRole('button', { name: 'Create campaign' }))
async function setPercent(value: string) {
  const input = screen.getByLabelText('Discount %')
  await userEvent.clear(input)
  await userEvent.type(input, value)
}

describe('discount campaigns (Req 11)', () => {
  it('needs at least one product', async () => {
    render(<DiscountsPanel />)
    await screen.findByLabelText(/Kenya/)
    await create()
    expect(screen.getByText('Choose at least one product.')).toBeInTheDocument()
    expect(sales.createDiscount).not.toHaveBeenCalled()
  })

  it.each(['0', '100', '12.5'])('refuses %s percent', async (value) => {
    render(<DiscountsPanel />)
    await userEvent.click(await screen.findByLabelText(/Kenya/))
    await setPercent(value)
    await create()
    expect(screen.getByText('Enter a whole percentage from 1 to 99.')).toBeInTheDocument()
    expect(sales.createDiscount).not.toHaveBeenCalled()
  })

  it('previews the new price, rounded like the backend (499.90 at 25% = 374.93)', async () => {
    render(<DiscountsPanel />)
    await userEvent.click(await screen.findByLabelText(/Kenya/))
    await setPercent('25')
    const preview = screen.getByText('New prices').parentElement as HTMLElement
    expect(preview.textContent).toContain(formatPrice(374.93))
  })

  it('creates the campaign for the chosen products and reloads the list', async () => {
    vi.mocked(sales.createDiscount).mockResolvedValue(campaign)
    render(<DiscountsPanel />)
    await userEvent.click(await screen.findByLabelText(/Brazil/))
    await create()
    expect(sales.createDiscount).toHaveBeenCalledWith(expect.objectContaining({ productIds: [2], percent: 20, startsAt: undefined }))
    await waitFor(() => expect(sales.listDiscounts).toHaveBeenCalledTimes(2))
  })

  it('shows a field error from the server next to the field', async () => {
    vi.mocked(sales.createDiscount).mockRejectedValue(new ApiError('Invalid', 400, { ends_at: ['Must be in the future.'] }))
    render(<DiscountsPanel />)
    await userEvent.click(await screen.findByLabelText(/Kenya/))
    await create()
    expect(await screen.findByText('Must be in the future.')).toBeInTheDocument()
  })

  it('asks before stopping a running campaign', async () => {
    vi.mocked(sales.listDiscounts).mockResolvedValue([campaign])
    vi.mocked(sales.stopDiscount).mockResolvedValue()
    render(<DiscountsPanel />)
    await userEvent.click(await screen.findByRole('button', { name: 'Stop' }))
    expect(sales.stopDiscount).not.toHaveBeenCalled()
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Stop campaign' }))
    await waitFor(() => expect(sales.stopDiscount).toHaveBeenCalledWith(3))
  })
})
