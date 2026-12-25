import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { toast, useToasts } from '@/lib/toast'

afterEach(() => useToasts.setState({ toasts: [] }))

describe('toast store (KAN-30)', () => {
  it('does not stack the same message twice', () => {
    toast.success('Added to cart')
    toast.success('Added to cart')
    expect(useToasts.getState().toasts).toHaveLength(1)
  })

  it('keeps at most three toasts on screen', () => {
    ;['a', 'b', 'c', 'd'].forEach((m) => toast(m))
    expect(useToasts.getState().toasts.map((t) => t.message)).toEqual(['b', 'c', 'd'])
  })
})

describe('ConfirmDialog (KAN-49)', () => {
  function renderDialog(onConfirm: () => Promise<unknown>) {
    const onOpenChange = vi.fn()
    render(<ConfirmDialog open onOpenChange={onOpenChange} title="Delete Kenya AA?" confirmLabel="Delete" destructive onConfirm={onConfirm} />)
    return onOpenChange
  }

  it('closes once the action succeeds', async () => {
    const onOpenChange = renderDialog(() => Promise.resolve())
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('stays open when the action fails, so it can be retried', async () => {
    const onOpenChange = renderDialog(() => Promise.reject(new Error('409')))
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled())
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })
})
