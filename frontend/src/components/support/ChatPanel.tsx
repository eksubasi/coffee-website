import { useEffect, useRef, useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  connectToConversation,
  type ChatEvent,
  type ChatMessage,
} from '@/lib/support-chat'

export function ChatPanel({ id, guest }: { id: string; guest: boolean }) {
  const socketRef = useRef<WebSocket | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [state, setState] = useState<'connecting' | 'connected' | 'closed'>('connecting')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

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

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = draft.trim()
    const socket = socketRef.current
    if (!text || socket?.readyState !== WebSocket.OPEN) return

    socket.send(JSON.stringify({ text }))
    setDraft('')
    setError('')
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

      <ul role="log" aria-label="Chat messages" className="max-h-64 space-y-2 overflow-y-auto">
        {messages.map((message) => (
          <li key={message.id} className="rounded-md bg-muted p-2 text-sm">
            <strong>{message.sender_role === 'support_agent' ? 'Support' : 'Customer'}</strong>
            <p className="whitespace-pre-wrap break-words">{message.text}</p>
          </li>
        ))}
      </ul>

      <form onSubmit={send} className="space-y-2">
        <Textarea
          aria-label="Message"
          placeholder="Write a message"
          maxLength={2000}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button type="submit" disabled={state !== 'connected' || !draft.trim()}>
          Send
        </Button>
      </form>
    </div>
  )
}