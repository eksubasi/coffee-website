import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { StaffRoute } from '@/components/auth/StaffRoute'
import { AuthContext, type AuthState } from '@/context/auth-context'
import type { Role } from '@/lib/auth'
import { sectionsFor } from '@/lib/manage-nav'
import { useToasts } from '@/lib/toast'

function auth(role?: Role): AuthState {
  return {
    status: role ? 'authenticated' : 'anonymous',
    user: role ? ({ id: 1, email: `${role}@x.dev`, fullName: 'X', role } as AuthState['user']) : null,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    updateUser: vi.fn(),
  }
}

/** /manage (staff only) with a sales-only sub page, plus the pages a guard can send you to. */
function renderAt(path: string, role?: Role) {
  return render(
    <AuthContext.Provider value={auth(role)}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={<p>Store home</p>} />
          <Route path="/login" element={<p>Login page</p>} />
          <Route path="/manage" element={<StaffRoute />}>
            <Route index element={<p>Manager overview</p>} />
            <Route path="revenue" element={<StaffRoute roles={['sales_manager']} />}>
              <Route index element={<p>Revenue page</p>} />
            </Route>
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

afterEach(() => useToasts.setState({ toasts: [] }))

describe('manager area guard (KAN-49)', () => {
  it('sends visitors who are not logged in to the login page', () => {
    renderAt('/manage')
    expect(screen.getByText('Login page')).toBeInTheDocument()
  })

  it('sends customers back to the store with a message', () => {
    renderAt('/manage', 'customer')
    expect(screen.getByText('Store home')).toBeInTheDocument()
    expect(useToasts.getState().toasts[0]?.message).toMatch(/only for Brewnook staff/)
  })

  it('lets staff in', () => {
    renderAt('/manage', 'support_agent')
    expect(screen.getByText('Manager overview')).toBeInTheDocument()
  })

  it("keeps staff out of another role's pages", () => {
    renderAt('/manage/revenue', 'product_manager')
    expect(screen.getByText('Manager overview')).toBeInTheDocument()
  })

  it('opens a page for the role it belongs to', () => {
    renderAt('/manage/revenue', 'sales_manager')
    expect(screen.getByText('Revenue page')).toBeInTheDocument()
  })

  it('builds each role menu from the section list', () => {
    const paths = (role: Role) => sectionsFor(role).map((s) => s.path)
    expect(paths('product_manager')).toEqual(expect.arrayContaining(['products', 'categories', 'deliveries', 'comments', 'invoices']))
    expect(paths('sales_manager')).toEqual(expect.arrayContaining(['sales', 'revenue', 'refunds', 'invoices']))
    expect(paths('support_agent')).toEqual(['support'])
    expect(paths('customer')).toEqual([])
  })
})
