import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ChatWidget } from '@/components/chat/ChatWidget'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthContext, type AuthState } from '@/context/auth-context'
import type { ChatMessage, ChatStatus } from '@/lib/chat'

const chat = vi.hoisted(() => ({
  value: { status: 'open', error: undefined, messages: [], send: vi.fn(), retry: vi.fn() } as {
    status: ChatStatus
    error?: string
    messages: ChatMessage[]
    send: ReturnType<typeof vi.fn>
    retry: ReturnType<typeof vi.fn>
  },
  calls: [] as Array<[string, boolean]>,
}))

vi.mock('@/lib/use-support-chat', () => ({
  useSupportChat: (owner: string, active: boolean) => {
    chat.calls.push([owner, active])
    return chat.value
  },
}))

const auth = (status: AuthState['status'], role?: string): AuthState => ({
  status,
  user: role ? ({ id: 5, email: 'x@y.z', fullName: 'X', role } as unknown as AuthState['user']) : null,
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
})

function renderWidget(state: AuthState) {
  return render(
    <AuthContext.Provider value={state}>
      <TooltipProvider>
        <ChatWidget />
      </TooltipProvider>
    </AuthContext.Provider>,
  )
}

afterEach(() => {
  chat.value = { status: 'open', error: undefined, messages: [], send: vi.fn(), retry: vi.fn() }
  chat.calls = []
})

describe('ChatWidget', () => {
  it('is shown to guests and customers', () => {
    renderWidget(auth('anonymous'))
    expect(screen.getByTestId('chat-toggle')).toBeInTheDocument()
  })

  it('is hidden from staff accounts and while the session is loading', () => {
    const { unmount } = renderWidget(auth('authenticated', 'product_manager'))
    expect(screen.queryByTestId('chat-toggle')).not.toBeInTheDocument()
    unmount()
    renderWidget(auth('loading'))
    expect(screen.queryByTestId('chat-toggle')).not.toBeInTheDocument()
  })

  it('does not connect until the visitor opens it', async () => {
    renderWidget(auth('anonymous'))
    expect(chat.calls.at(-1)).toEqual(['guest', false])
    await userEvent.click(screen.getByTestId('chat-toggle'))
    expect(chat.calls.at(-1)).toEqual(['guest', true])
  })

  it('uses a per-user owner for logged-in customers', async () => {
    renderWidget(auth('authenticated', 'customer'))
    await userEvent.click(screen.getByTestId('chat-toggle'))
    expect(chat.calls.at(-1)).toEqual(['user:5', true])
  })

  it('sends the typed text and clears the box', async () => {
    chat.value.send.mockReturnValue(true)
    renderWidget(auth('anonymous'))
    await userEvent.click(screen.getByTestId('chat-toggle'))
    await userEvent.type(screen.getByTestId('chat-input'), 'Hello there')
    await userEvent.click(screen.getByTestId('chat-send'))
    expect(chat.value.send).toHaveBeenCalledWith('Hello there')
    expect(screen.getByTestId('chat-input')).toHaveValue('')
  })

  it('cannot send while not connected', async () => {
    chat.value.status = 'reconnecting'
    renderWidget(auth('anonymous'))
    await userEvent.click(screen.getByTestId('chat-toggle'))
    await userEvent.type(screen.getByTestId('chat-input'), 'Hi')
    expect(screen.getByTestId('chat-send')).toBeDisabled()
    expect(screen.getByTestId('chat-status')).toHaveTextContent('Reconnecting')
  })

  it('shows who wrote each message and the unread count while closed', async () => {
    chat.value.messages = [
      { id: 1, senderRole: 'guest', text: 'Hi', createdAt: '' },
      { id: 2, senderRole: 'support_agent', text: 'Hello! How can we help?', createdAt: '' },
    ]
    renderWidget(auth('anonymous'))
    await userEvent.click(screen.getByTestId('chat-toggle')) // open
    const bubbles = screen.getAllByTestId('chat-message')
    expect(bubbles.map((b) => b.getAttribute('data-from'))).toEqual(['me', 'support'])
    await userEvent.click(screen.getByTestId('chat-toggle')) // close: everything read
    expect(screen.queryByTestId('chat-unread')).not.toBeInTheDocument()
  })

  it('offers a retry when the chat is disconnected', async () => {
    chat.value.status = 'closed'
    renderWidget(auth('anonymous'))
    await userEvent.click(screen.getByTestId('chat-toggle'))
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(chat.value.retry).toHaveBeenCalled()
  })

  it('closes with Escape', async () => {
    renderWidget(auth('anonymous'))
    await userEvent.click(screen.getByTestId('chat-toggle'))
    expect(screen.getByTestId('chat-panel')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByTestId('chat-panel')).not.toBeInTheDocument()
  })
})
