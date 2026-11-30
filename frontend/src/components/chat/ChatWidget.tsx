import { MessageCircle, Paperclip, Send, X } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAuth } from '@/context/auth-context'
import { CHAT_MAX_LENGTH, chatProblem, isFromSupport, type ChatMessage, type ChatStatus } from '@/lib/chat'
import { useSupportChat } from '@/lib/use-support-chat'
import { cn } from '@/lib/utils'

const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

const STATUS_TEXT: Record<ChatStatus, string> = {
  connecting: 'Connecting…',
  open: 'Online',
  reconnecting: 'Reconnecting…',
  closed: 'Disconnected',
  error: 'Chat is not available',
}

/**
 * Floating support chat (KAN-116, Req 13). Shown on every store page to guests and customers.
 * It only connects after the visitor opens it for the first time, so nobody gets an empty conversation.
 */
export function ChatWidget() {
  const { status: authStatus, user } = useAuth()
  // Staff accounts have their own support tools in /manage and cannot start a conversation.
  if (authStatus === 'loading' || (user && user.role !== 'customer')) return null
  return <ChatPanel owner={user ? `user:${user.id}` : 'guest'} />
}

function ChatPanel({ owner }: { owner: string }) {
  const [open, setOpen] = useState(false)
  const [everOpened, setEverOpened] = useState(false)
  const [readUpTo, setReadUpTo] = useState(0)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string>()
  const { status, error, messages, send, retry } = useSupportChat(owner, everOpened)

  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const lastIncomingId = messages.filter(isFromSupport).at(-1)?.id ?? 0
  const unread = open ? 0 : messages.filter((m) => isFromSupport(m) && m.id > readUpTo).length

  // Keep the newest message in view.
  useEffect(() => {
    const list = listRef.current
    if (open && list) list.scrollTop = list.scrollHeight
  }, [open, messages.length])

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  // Escape closes the chat from anywhere on the page while it is open.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setReadUpTo(lastIncomingId)
      setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, lastIncomingId])

  const toggle = () => {
    if (open) setReadUpTo(lastIncomingId)
    setOpen(!open)
    setEverOpened(true)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const found = chatProblem(text)
    setProblem(found)
    if (found) return
    if (!send(text)) return setProblem('Not connected yet. Please try again in a moment.')
    setText('')
    inputRef.current?.focus() // keep typing without clicking back into the box
  }

  const connected = status === 'open'
  const canRetry = status === 'closed' || status === 'error'

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-3 print:hidden">
      {open && (
        <section
          role="dialog"
          aria-label="Chat with support"
          data-testid="chat-panel"
          className="flex h-[min(32rem,calc(100dvh-7rem))] w-[calc(100vw-2rem)] max-w-sm flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xl"
        >
          <header className="flex items-center justify-between gap-2 bg-primary px-4 py-3 text-primary-foreground">
            <div>
              <h2 className="text-sm font-semibold">Chat with Brewnook</h2>
              <p className="text-xs opacity-90" data-testid="chat-status">
                {STATUS_TEXT[status]}
              </p>
            </div>
            <Button variant="ghost" size="icon" onClick={toggle} aria-label="Close chat" className="text-primary-foreground hover:bg-white/15 hover:text-primary-foreground">
              <X aria-hidden="true" />
            </Button>
          </header>

          <div ref={listRef} role="log" aria-live="polite" aria-label="Conversation" className="flex-1 space-y-3 overflow-y-auto p-4" data-testid="chat-messages">
            {messages.length === 0 && (
              <p className="text-sm text-muted-foreground" data-testid="chat-empty">
                Ask us about our coffee, equipment or an order. Your messages are saved, and a support agent will reply here.
              </p>
            )}
            {messages.map((message) => (
              <Bubble key={message.id} message={message} />
            ))}
          </div>

          <form onSubmit={submit} className="space-y-2 border-t p-3" noValidate>
            {(problem || error) && (
              <p className="text-xs text-destructive" role="alert" data-testid="chat-problem">
                {problem ?? error}
              </p>
            )}
            {canRetry && (
              <Button type="button" variant="outline" size="sm" onClick={retry}>
                Try again
              </Button>
            )}
            <div className="flex items-center gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  {/* Disabled buttons don't fire pointer events, so the tooltip hangs off a focusable wrapper. */}
                  <span tabIndex={0} className="inline-flex rounded-md" aria-label="Attachments are not supported yet">
                    <Button type="button" variant="ghost" size="icon" disabled aria-hidden="true" tabIndex={-1}>
                      <Paperclip aria-hidden="true" />
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>Attachments are not supported yet. Text messages only.</TooltipContent>
              </Tooltip>
              <Input
                ref={inputRef}
                value={text}
                maxLength={CHAT_MAX_LENGTH}
                onChange={(e) => {
                  setText(e.target.value)
                  if (problem) setProblem(undefined)
                }}
                placeholder="Type a message"
                aria-label="Your message"
                autoComplete="off"
                data-testid="chat-input"
              />
              <Button type="submit" size="icon" disabled={!connected || !text.trim()} aria-label="Send message" data-testid="chat-send">
                <Send aria-hidden="true" />
              </Button>
            </div>
          </form>
        </section>
      )}

      <Button
        size="lg"
        className="rounded-full shadow-lg"
        onClick={toggle}
        aria-expanded={open}
        aria-label={open ? 'Close chat' : unread > 0 ? `Open chat, ${unread} new message${unread === 1 ? '' : 's'}` : 'Open chat'}
        data-testid="chat-toggle"
      >
        {open ? <X aria-hidden="true" /> : <MessageCircle aria-hidden="true" />}
        <span className="hidden sm:inline">{open ? 'Close' : 'Chat'}</span>
        {unread > 0 && (
          <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-xs text-white" data-testid="chat-unread">
            {unread}
          </span>
        )}
      </Button>
    </div>
  )
}

function Bubble({ message }: { message: ChatMessage }) {
  const support = isFromSupport(message)
  return (
    <div className={cn('flex flex-col gap-1', support ? 'items-start' : 'items-end')} data-testid="chat-message" data-from={support ? 'support' : 'me'}>
      <p className={cn('max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm', support ? 'bg-secondary text-secondary-foreground' : 'bg-primary text-primary-foreground')}>
        {message.text}
      </p>
      <span className="px-1 text-xs text-muted-foreground">
        {support ? 'Support' : 'You'}
        {message.createdAt && ` · ${timeFormat.format(new Date(message.createdAt))}`}
      </span>
    </div>
  )
}
