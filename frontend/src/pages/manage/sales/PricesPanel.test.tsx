import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api'
import * as sales from '@/lib/manage-sales'
import type { PricedProduct } from '@/lib/manage-sales'
import { useToasts } from '@/lib/toast'

import { PricesPanel } from './PricesPanel'

vi.mock('@/lib/manage-sales', async (orig) => ({ ...(await orig<typeof import('@/lib/manage-sales')>()), listPricing: vi.fn(), setPrice: vi.fn() }))

const kenya: PricedProduct = { id: 1, name: 'Kenya', model: 'KE', categoryName: 'Coffee', stock: 5, price: 500, discountedPrice: 500, discountRate: null }

beforeEach(() => {
  vi.mocked(sales.listPricing).mockResolvedValue([kenya, { ...kenya, id: 2, name: 'Kettle', categoryName: 'Equipment' }])
})
afterEach(() => {
  vi.clearAllMocks()
  useToasts.setState({ toasts: [] })
})

const field = () => screen.findByLabelText('Base price of Kenya in TRY')
const saveButton = () => screen.getByRole('button', { name: 'Save price of Kenya' })

describe('price table (Req 11)', () => {
  it('saves a changed price', async () => {
    vi.mocked(sales.setPrice).mockResolvedValue({ ...kenya, price: 549.5, discountedPrice: 549.5 })
    render(<PricesPanel />)
    const input = await field()
    expect(saveButton()).toBeDisabled() // nothing changed yet
    await userEvent.clear(input)
    await userEvent.type(input, '549.5')
    await userEvent.click(saveButton())
    expect(sales.setPrice).toHaveBeenCalledWith(1, 549.5)
    await waitFor(async () => expect(await field()).toHaveValue(549.5))
  })

  it.each(['0', '-5'])('does not accept %s as a price', async (value) => {
    render(<PricesPanel />)
    const input = await field()
    await userEvent.clear(input)
    await userEvent.type(input, value)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(saveButton()).toBeDisabled()
  })

  it('shows why the server refused a price', async () => {
    vi.mocked(sales.setPrice).mockRejectedValue(new ApiError('Price is too high.', 400))
    render(<PricesPanel />)
    const input = await field()
    await userEvent.clear(input)
    await userEvent.type(input, '900')
    await userEvent.click(saveButton())
    await waitFor(() => expect(useToasts.getState().toasts.at(-1)?.message).toBe('Price is too high.'))
  })

  it('filters by name or category', async () => {
    render(<PricesPanel />)
    await field()
    await userEvent.type(screen.getByLabelText('Filter products'), 'equip')
    expect(screen.queryByText('Kenya')).not.toBeInTheDocument()
    expect(screen.getByText('Kettle')).toBeInTheDocument()
  })
})
