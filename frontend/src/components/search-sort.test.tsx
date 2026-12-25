import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SearchBar } from '@/components/SearchBar'
import { SortSelect } from '@/components/SortSelect'
import { parseSort } from '@/lib/catalog'

/** Prints the current URL so the tests can check it. */
function Location() {
  const { pathname, search } = useLocation()
  return <output data-testid="url">{pathname + search}</output>
}

function renderAt(url: string, ui: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              {ui}
              <Location />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

const url = () => screen.getByTestId('url').textContent

afterEach(() => vi.useRealTimers())

describe('SortSelect (KAN-28)', () => {
  it('writes the sort to the URL and keeps the search query', async () => {
    renderAt('/search?q=espresso', <SortSelect />)
    await userEvent.selectOptions(screen.getByLabelText('Sort by'), 'price-asc')
    expect(url()).toBe('/search?q=espresso&sort=price-asc')
  })

  it('removes ?sort when the default order is chosen again', async () => {
    renderAt('/category/1?sort=popularity', <SortSelect />)
    expect(screen.getByLabelText('Sort by')).toHaveValue('popularity')
    await userEvent.selectOptions(screen.getByLabelText('Sort by'), '')
    expect(url()).toBe('/category/1')
  })

  it('ignores unknown sort values typed into the URL', () => {
    expect(parseSort('cheapest-first')).toBe('')
    expect(parseSort(null)).toBe('')
    expect(parseSort('price-desc')).toBe('price-desc')
  })
})

describe('SearchBar (KAN-28)', () => {
  it('opens /search?q= after a short pause in typing', () => {
    vi.useFakeTimers()
    renderAt('/', <SearchBar />)
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search products' }), { target: { value: 'kenya' } })
    expect(url()).toBe('/') // not yet: debounced

    act(() => vi.advanceTimersByTime(300))
    expect(url()).toBe('/search?q=kenya')
  })

  it('searches immediately on Enter and keeps the chosen sort on the search page', async () => {
    renderAt('/search?q=tea&sort=price-desc', <SearchBar />)
    const box = screen.getByRole('searchbox', { name: 'Search products' })
    expect(box).toHaveValue('tea')

    await userEvent.clear(box)
    await userEvent.type(box, 'moka{Enter}')
    expect(url()).toBe('/search?q=moka&sort=price-desc')
  })
})
