import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as catalog from '@/lib/catalog'
import { HomePage } from '@/pages/HomePage'

vi.mock('@/lib/catalog', async (orig) => ({ ...(await orig<typeof import('@/lib/catalog')>()), getCategories: vi.fn() }))

afterEach(() => vi.clearAllMocks())

describe('HomePage', () => {
  it('shows the hero, a way to start browsing and the category tiles', async () => {
    vi.mocked(catalog.getCategories).mockResolvedValue([{ id: '1', name: 'Coffee beans', description: 'Whole beans' }] as never)
    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Start browsing/ })).toHaveAttribute('href', '#categories-heading')
    expect(await screen.findAllByTestId('category-tile')).toHaveLength(1)
    expect(screen.getByRole('list', { name: 'Why Brewnook' }).children).toHaveLength(3)
  })
})
