import { KeyRound, MapPin, Pencil, UserRound } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { FormField } from '@/components/FormField'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/context/auth-context'
import { ApiError } from '@/lib/api'
import { changePassword, updateHomeAddress, type User } from '@/lib/auth'
import { isStaff, ROLE_LABELS } from '@/lib/manage-nav'
import { toast } from '@/lib/toast'
import { usePageTitle } from '@/lib/use-page-title'

/** The backend already masks the tax ID (KAN-85: only the last 2 digits); show its stars as dots. */
function displayTaxId(masked: string): string {
  return masked ? masked.replace(/\*/g, '•') : 'Not provided'
}

/** First message from a DRF field error like {"new_password": ["Too short."]}. */
function fieldError(e: unknown, field: string): string | undefined {
  if (!(e instanceof ApiError) || !e.data || typeof e.data !== 'object') return undefined
  const value = (e.data as Record<string, unknown>)[field]
  return Array.isArray(value) ? value.join(' ') : typeof value === 'string' ? value : undefined
}

/**
 * /profile — the logged-in user's details (KAN-64, Req 14).
 * Name, email and tax ID are shown as registered (the tax ID masked); the home address can be
 * edited and becomes the default delivery address at checkout; the password can be changed.
 */
export function ProfilePage() {
  const { user } = useAuth()
  usePageTitle('Your profile')
  if (!user) return null // ProtectedRoute only renders this page for logged-in users

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="type-title">Your profile</h1>
        <p className="type-caption">Your account details as you registered them.</p>
      </div>
      <AccountDetails user={user} />
      {/* key: start from the saved address again after it changes */}
      <HomeAddress key={user.homeAddress} user={user} />
      <ChangePassword />
    </div>
  )
}

function Card({ icon, title, action, children }: { icon: ReactNode; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-xl border bg-card p-5" aria-label={title}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-semibold">
          <span className="text-accent-strong">{icon}</span>
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function AccountDetails({ user }: { user: User }) {
  const rows: [string, string][] = [
    ['Name', user.fullName || '—'],
    ['Email', user.email],
    ['Tax ID', displayTaxId(user.taxId)],
  ]
  if (isStaff(user.role)) rows.push(['Role', ROLE_LABELS[user.role]])

  return (
    <Card icon={<UserRound className="size-4" aria-hidden="true" />} title="Account">
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[8rem_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium break-words" data-testid={`profile-${label.toLowerCase().replace(' ', '-')}`}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        Your name, email and tax ID appear on your invoices, so they can’t be changed here. Contact support if
        something is wrong.
      </p>
    </Card>
  )
}

function HomeAddress({ user }: { user: User }) {
  const { updateUser } = useAuth()
  const [editing, setEditing] = useState(false)
  const [address, setAddress] = useState(user.homeAddress)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!address.trim()) {
      setError('Enter your home address.')
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      updateUser(await updateHomeAddress(address.trim()))
      toast.success('Address saved. It’s now your default delivery address.')
      // The new user.homeAddress remounts this card (key in ProfilePage), which closes the form.
      setEditing(false)
    } catch (e) {
      setError(fieldError(e, 'home_address') ?? (e instanceof ApiError && e.status !== 0 ? e.message : 'Could not reach the server. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card
      icon={<MapPin className="size-4" aria-hidden="true" />}
      title="Home address"
      action={
        !editing && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil aria-hidden="true" /> Edit
          </Button>
        )
      }
    >
      {editing ? (
        <form onSubmit={onSubmit} noValidate className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="home-address">Address</Label>
            <textarea
              id="home-address"
              rows={3}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'home-address-error' : 'home-address-hint'}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive md:text-sm"
            />
            {error ? (
              <p id="home-address-error" className="text-xs text-destructive">
                {error}
              </p>
            ) : (
              <p id="home-address-hint" className="text-xs text-muted-foreground">
                Used as the default delivery address at checkout. You can still change it per order.
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setAddress(user.homeAddress)
                setError(undefined)
                setEditing(false)
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save address'}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <p className="whitespace-pre-line text-sm" data-testid="profile-address">
            {user.homeAddress || <span className="text-muted-foreground">No address saved yet.</span>}
          </p>
          {user.role === 'customer' && (
            <p className="text-xs text-muted-foreground">
              Filled in automatically at{' '}
              <Link to="/checkout" className="text-accent-strong underline">
                checkout
              </Link>
              .
            </p>
          )}
        </>
      )}
    </Card>
  )
}

type PasswordErrors = { current?: string; next?: string; confirm?: string }

function ChangePassword() {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<PasswordErrors>({})
  const [formError, setFormError] = useState<string>()
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setFormError(undefined)
    const found: PasswordErrors = {}
    if (!current) found.current = 'Enter your current password.'
    if (!next) found.next = 'Enter a new password.'
    if (next && confirm !== next) found.confirm = 'The passwords don’t match.'
    setErrors(found)
    if (Object.keys(found).length > 0) return

    setBusy(true)
    try {
      await changePassword(current, next)
      setCurrent('')
      setNext('')
      setConfirm('')
      toast.success('Password changed. Other devices have been signed out.')
    } catch (e) {
      const fromServer: PasswordErrors = { current: fieldError(e, 'current_password'), next: fieldError(e, 'new_password') }
      if (fromServer.current || fromServer.next) setErrors(fromServer)
      else if (e instanceof ApiError && e.status === 429) setFormError('Too many attempts. Wait a minute and try again.')
      else setFormError(e instanceof ApiError && e.status !== 0 ? e.message : 'Could not reach the server. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card icon={<KeyRound className="size-4" aria-hidden="true" />} title="Change password">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError && (
          <Alert variant="destructive">
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}
        <FormField
          id="current-password"
          label="Current password"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          error={errors.current}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id="new-password"
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="At least 8 characters, not too common."
            value={next}
            onChange={(e) => setNext(e.target.value)}
            error={errors.next}
          />
          <FormField
            id="confirm-password"
            label="Repeat new password"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            error={errors.confirm}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">You stay signed in here; other devices are signed out.</p>
          <Button type="submit" disabled={busy}>
            {busy ? 'Changing…' : 'Change password'}
          </Button>
        </div>
      </form>
    </Card>
  )
}
