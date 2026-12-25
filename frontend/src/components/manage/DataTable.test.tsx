import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { DataTable, type Column } from '@/components/manage/DataTable'

interface Row {
  id: number
  name: string
  price: number
}

const rows: Row[] = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: `Item ${String(i + 1).padStart(2, '0')}`, price: (i * 37) % 100 }))
const columns: Column<Row>[] = [
  { id: 'name', header: 'Name', sortValue: (r) => r.name },
  { id: 'price', header: 'Price', sortValue: (r) => r.price },
]

const firstColumn = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0].textContent)

describe('DataTable (KAN-49)', () => {
  it('shows 10 rows per page and moves between pages', async () => {
    render(<DataTable caption="Items" columns={columns} rows={rows} rowKey={(r) => r.id} />)
    expect(firstColumn()).toHaveLength(10)
    expect(screen.getByText('Showing 1–10 of 12')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(firstColumn()).toEqual(['Item 11', 'Item 12'])
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
  })

  it('sorts ascending, then descending, when a header is clicked', async () => {
    render(<DataTable caption="Items" columns={columns} rows={rows} rowKey={(r) => r.id} pageSize={20} />)
    const nameHeader = screen.getByRole('columnheader', { name: /Name/ })

    await userEvent.click(within(nameHeader).getByRole('button'))
    expect(nameHeader).toHaveAttribute('aria-sort', 'ascending')
    expect(firstColumn()[0]).toBe('Item 01')

    await userEvent.click(within(nameHeader).getByRole('button'))
    expect(nameHeader).toHaveAttribute('aria-sort', 'descending')
    expect(firstColumn()[0]).toBe('Item 12')
  })

  it('shows the empty message when there are no rows', () => {
    render(<DataTable caption="Items" columns={columns} rows={[]} rowKey={(r) => r.id} empty={<p>Nothing here</p>} />)
    expect(screen.getByText('Nothing here')).toBeInTheDocument()
  })
})
