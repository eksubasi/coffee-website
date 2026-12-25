import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WishlistButton } from '@/components/WishlistButton'
import { AuthContext, type AuthState } from '@/context/auth-context'
import { useWishlist } from '@/store/wishlist'

vi.mock('@/lib/wishlist', () => ({ getWishlist: vi.fn(), addToWishlist: vi.fn().mockResolvedValue(undefined), removeFromWishlist: vi.fn().mockResolvedValue(undefined) }))

const auth = (status: AuthState['status'], role?: string): AuthState => ({
  status,
  user: role ? ({ id: 1, email: 'x@y.z', fullName: 'X', role } as unknown as AuthState['user']) : null,
  login: vi.fn(),
  register: vi.fn(),
  updateUser: vi.fn(),
  logout: vi.fn(),
})

function LoginProbe() {
  const state = useLocation().state as { from?: string } | null
  return <p data-testid="login-page">login from {state?.from}</p>
}

function renderButton(state: AuthState) {
  return render(
    <MemoryRouter initialEntries={['/product/3?x=1']}>
      <AuthContext.Provider value={state}>
        <Routes>
          <Route path="/product/:id" element={<WishlistButton productId={3} productName="Brazil" />} />
          <Route path="/login" element={<LoginProbe />} />
        </Routes>
      </AuthContext.Provider>
    </MemoryRouter>,
  )
}

afterEach(() => useWishlist.getState().clear())

describe('WishlistButton', () => {
  it('sends a guest to the login page and remembers where they were', async () => {
    renderButton(auth('anonymous'))
    await userEvent.click(screen.getByRole('button', { name: 'Add Brazil to wishlist' }))
    expect(screen.getByTestId('login-page')).toHaveTextContent('login from /product/3?x=1')
  })

  it('is hidden for staff and while the session loads', () => {
    const { unmount } = renderButton(auth('authenticated', 'sales_manager'))
    expect(screen.queryByTestId('wishlist-button')).not.toBeInTheDocument()
    unmount()
    renderButton(auth('loading'))
    expect(screen.queryByTestId('wishlist-button')).not.toBeInTheDocument()
  })

  it('saves and un-saves for a customer, with a matching label and pressed state', async () => {
    renderButton(auth('authenticated', 'customer'))
    const button = screen.getByRole('button', { name: 'Add Brazil to wishlist' })
    expect(button).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(button)
    const saved = await screen.findByRole('button', { name: 'Remove Brazil from wishlist' })
    expect(saved).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(saved)
    expect(await screen.findByRole('button', { name: 'Add Brazil to wishlist' })).toHaveAttribute('aria-pressed', 'false')
  })
})
