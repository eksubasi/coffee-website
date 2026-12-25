import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import {
  connectToConversation,
  type ChatEvent,
  type ChatMessage,
  downloadSupportAttachment,
  uploadSupportAttachment,
  type ChatAttachment,
} from '@/lib/support-chat'

interface ChatPanelProps {
  id: string
  guest: boolean
  /** Whose side the messages are shown from: own messages sit on the right. */
  viewer?: 'customer' | 'agent'
  /** False hides the composer behind `sendHint` (e.g. an agent who has not claimed the chat). */
  canSend?: boolean
  sendHint?: string
  /** Extra classes for the message list, e.g. a taller max height. */
  logClassName?: string
}

export function ChatPanel({ id, guest, viewer = 'customer', canSend = true, sendHint, logClassName }: ChatPanelProps) {
  const socketRef = useRef<WebSocket | null>(null)
  const logRef = useRef<HTMLUListElement>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [state, setState] = useState<'connecting' | 'connected' | 'closed'>('connecting')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [file, setFile] = useState<File | null>(null)
  const [sending, setSending] = useState(false)
  const fileInput = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let cancelled = false

    void connectToConversation(id, guest)
      .then((socket) => {
        if (cancelled) {
          socket.close()
          return
        }

        socketRef.current = socket
        socket.onopen = () => {
          if (!cancelled) setState('connected')
        }
        socket.onclose = () => {
          if (!cancelled) setState('closed')
        }
        socket.onerror = () => {
          if (!cancelled) setError('Could not connect to support.')
        }
        socket.onmessage = ({ data }) => {
          if (cancelled) return

          const event = JSON.parse(data) as ChatEvent
          if (event.type === 'error') {
            setError(event.detail)
            return
          }

          if (event.type === 'history') {
            setMessages(event.messages)
          } else if (event.type === 'message') {
            setMessages((current) =>
              current.some((message) => message.id === event.message.id)
                ? current
                : [...current, event.message],
            )
          }
        }
      })
      .catch((reason: unknown) => {
        if (cancelled) return
        setState('closed')
        setError(reason instanceof Error ? reason.message : 'Could not open the chat.')
      })

    return () => {
      cancelled = true
      socketRef.current?.close()
      socketRef.current = null
    }
  }, [id, guest, attempt])

  // Keep the newest message in view.
  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [messages])

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter makes a new line.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const text = draft.trim()
    const socket = socketRef.current
    if (sending || (!text && !file) || socket?.readyState !== WebSocket.OPEN) return

    setError('')
    setSending(true)

    try {
      const attachment = file ? await uploadSupportAttachment(id, file, guest) : null
      if (socketRef.current !== socket || socket.readyState !== WebSocket.OPEN) {
        throw new Error('The chat disconnected. Reconnect and try again.')
      }

      socket.send(JSON.stringify({ text, attachment_id: attachment?.id }))
      setDraft('')
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not send attachment.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="space-y-3">
      {state === 'connecting' && <p role="status">Connecting…</p>}
      {state === 'closed' && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setError('')
            setState('connecting')
            setAttempt((current) => current + 1)
          }}
        >
          Reconnect
        </Button>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <ul
        ref={logRef}
        role="log"
        aria-label="Chat messages"
        className={cn('max-h-64 space-y-2 overflow-y-auto', logClassName)}
      >
        {state === 'connected' && messages.length === 0 && (
          <li className="py-6 text-center text-sm text-muted-foreground">No messages yet.</li>
        )}
        {messages.map((message) => {
          const fromAgent = message.sender_role === 'support_agent'
          const own = viewer === 'agent' ? fromAgent : !fromAgent
          return (
            <li key={message.id} className={cn('flex', own ? 'justify-end' : 'justify-start')}>
              <div
                className={cn(
                  'max-w-[85%] rounded-2xl px-3 py-2 text-sm',
                  own ? 'rounded-br-sm bg-primary text-primary-foreground' : 'rounded-bl-sm bg-muted',
                )}
              >
                <strong className="block text-xs opacity-80">{fromAgent ? 'Support' : 'Customer'}</strong>
                {message.text && <p className="whitespace-pre-wrap break-words">{message.text}</p>}
                {message.attachment && <AttachmentView attachment={message.attachment} />}
                <time dateTime={message.created_at} className="mt-0.5 block text-right text-[10px] opacity-70">
                  {new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </time>
              </div>
            </li>
          )
        })}
      </ul>

      {canSend ? (
        <form onSubmit={(event) => void send(event)} className="space-y-2">
          <Textarea
            aria-label="Message"
            placeholder="Write a message"
            maxLength={2000}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <div className="flex min-w-0 items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              aria-label="Attach a file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.mp4,.webm"
              className="hidden"
              disabled={sending}
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              disabled={sending}
              onClick={() => fileInput.current?.click()}
            >
              {file ? 'Change file' : 'Attach file'}
            </Button>

            {file && (
              <span className="min-w-0 truncate text-sm text-muted-foreground" title={file.name}>
                {file.name}
              </span>
            )}
          </div>
          <Button
            type="submit"
            disabled={sending || state !== 'connected' || (!draft.trim() && !file)}
          >
            {sending ? 'Sending…' : 'Send'}
          </Button>
        </form>
      ) : (
        <p className="rounded-md border border-dashed p-3 text-center text-sm text-muted-foreground">{sendHint}</p>
      )}
    </div>
  )
}

function AttachmentView({ attachment }: { attachment: ChatAttachment }) {
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')
  const { id, name, content_type: contentType } = attachment

  useEffect(() => {
    if (!contentType.startsWith('image/')) return

    let cancelled = false
    let url: string | undefined

    void downloadSupportAttachment(id)
      .then((blob) => {
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setPreview(url)
      })
      .catch(() => {
        if (!cancelled) setError('Could not load the image preview.')
      })

    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, contentType])

  async function download() {
    setError('')
    try {
      const blob = await downloadSupportAttachment(id)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setError('Could not download the attachment.')
    }
  }

  return (
    <div className="mt-2 space-y-1">
      {preview && <img src={preview} alt={name} className="max-h-48 max-w-full rounded-md" />}
      <button type="button" className="break-all underline" onClick={() => void download()}>
        Download {name}
      </button>
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </div>
  )
}