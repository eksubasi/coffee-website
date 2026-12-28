import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AuthContext, type AuthState } from '@/context/auth-context'
import { ApiError } from '@/lib/api'
import * as authApi from '@/lib/auth'
import type { User } from '@/lib/auth'
import { ProfilePage } from '@/pages/ProfilePage'

vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), updateHomeAddress: vi.fn(), changePassword: vi.fn() }))

const ada: User = { id: 1, email: 'ada@example.com', fullName: 'Ada Lovelace', taxId: '*********01', homeAddress: 'Old Street 1', role: 'customer' }
const updateUser = vi.fn()

function renderProfile(user: User = ada) {
  const value: AuthState = { status: 'authenticated', user, login: vi.fn(), register: vi.fn(), logout: vi.fn(), updateUser }
  render(
    <AuthContext.Provider value={value}>
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}
async function fillPasswords(current: string, next: string, repeat: string) {
  if (current) await userEvent.type(screen.getByLabelText('Current password'), current)
  if (next) await userEvent.type(screen.getByLabelText('New password'), next)
  if (repeat) await userEvent.type(screen.getByLabelText('Repeat new password'), repeat)
  await userEvent.click(screen.getByRole('button', { name: 'Change password' }))
}

afterEach(() => vi.clearAllMocks())

describe('profile details (Req 14)', () => {
  it('shows name, email and address, and the tax ID only masked', () => {
    renderProfile()
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ada Lovelace')
    expect(screen.getByTestId('profile-email')).toHaveTextContent('ada@example.com')
    expect(screen.getByTestId('profile-address')).toHaveTextContent('Old Street 1')
    expect(screen.getByTestId('profile-tax-id')).toHaveTextContent('•••••••••01')
    expect(screen.queryByTestId('profile-role')).not.toBeInTheDocument()
  })

  it('shows staff their role', () => {
    renderProfile({ ...ada, role: 'sales_manager' })
    expect(screen.getByTestId('profile-role')).toHaveTextContent(/sales manager/i)
  })
})

describe('home address', () => {
  async function edit(text: string) {
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const box = screen.getByLabelText('Address')
    await userEvent.clear(box)
    if (text) await userEvent.type(box, text)
  }

  it('saves the trimmed address and updates the logged-in user', async () => {
    const saved = { ...ada, homeAddress: 'New Street 2' }
    vi.mocked(authApi.updateHomeAddress).mockResolvedValue(saved)
    renderProfile()
    await edit('  New Street 2 ')
    await userEvent.click(screen.getByRole('button', { name: 'Save address' }))
    expect(authApi.updateHomeAddress).toHaveBeenCalledWith('New Street 2')
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith(saved))
  })

  it('does not save an empty address', async () => {
    renderProfile()
    await edit('')
    await userEvent.click(screen.getByRole('button', { name: 'Save address' }))
    expect(screen.getByText('Enter your home address.')).toBeInTheDocument()
    expect(authApi.updateHomeAddress).not.toHaveBeenCalled()
  })

  it('goes back to the saved address on Cancel', async () => {
    renderProfile()
    await edit('Typo')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByTestId('profile-address')).toHaveTextContent('Old Street 1')
  })
})

describe('change password', () => {
  it('stops when the new passwords differ', async () => {
    renderProfile()
    await fillPasswords('old-pass', 'new-pass-1', 'new-pass-2')
    expect(screen.getByText('The passwords don’t match.')).toBeInTheDocument()
    expect(authApi.changePassword).not.toHaveBeenCalled()
  })

  it('changes the password and empties the form', async () => {
    vi.mocked(authApi.changePassword).mockResolvedValue()
    renderProfile()
    await fillPasswords('old-pass', 'new-pass-1', 'new-pass-1')
    expect(authApi.changePassword).toHaveBeenCalledWith('old-pass', 'new-pass-1')
    await waitFor(() => expect(screen.getByLabelText('New password')).toHaveValue(''))
  })

  it('shows a wrong current password next to its field', async () => {
    vi.mocked(authApi.changePassword).mockRejectedValue(new ApiError('Invalid', 400, { current_password: ['Wrong password.'] }))
    renderProfile()
    await fillPasswords('nope', 'new-pass-1', 'new-pass-1')
    expect(await screen.findByText('Wrong password.')).toBeInTheDocument()
    expect(screen.getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'true')
  })

  it('explains the attempt limit', async () => {
    vi.mocked(authApi.changePassword).mockRejectedValue(new ApiError('Throttled', 429))
    renderProfile()
    await fillPasswords('old-pass', 'new-pass-1', 'new-pass-1')
    expect(await screen.findByText(/Too many attempts/)).toBeInTheDocument()
  })
})
