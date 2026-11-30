import { useCallback, useEffect, useRef, useState } from 'react'

import { ApiError } from '@/lib/api'
import {
  clearConversationId,
  createConversation,
  fetchCsrfToken,
  getTicket,
  loadConversationId,
  mergeMessages,
  normaliseMessage,
  saveConversationId,
  socketUrl,
  type ChatMessage,
  type ChatStatus,
} from '@/lib/chat'

const MAX_RETRIES = 5

interface Connection {
  owner: string
  status: ChatStatus
  error?: string
}

/**
 * Connects to the support chat while `active` is true. `owner` identifies the visitor ("guest" or
 * "user:<id>"): when it changes (login / logout) the old socket is dropped and a new conversation is used.
 */
export function useSupportChat(owner: string, active: boolean) {
  const [connection, setConnection] = useState<Connection>()
  const [log, setLog] = useState<{ owner: string; messages: ChatMessage[] }>({ owner, messages: [] })
  const [attempt, setAttempt] = useState(0)
  const socketRef = useRef<WebSocket | null>(null)

  useEffect(() => {
    if (!active) return
    let cancelled = false
    let retries = 0
    let socket: WebSocket | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let csrf = ''

    const report = (status: ChatStatus, error?: string) => {
      if (!cancelled) setConnection({ owner, status, error })
    }
    const addMessages = (incoming: ChatMessage[]) =>
      setLog((current) => ({ owner, messages: mergeMessages(current.owner === owner ? current.messages : [], incoming) }))

    const scheduleRetry = () => {
      if (cancelled) return
      if (retries >= MAX_RETRIES) return report('closed')
      retries += 1
      report('reconnecting')
      timer = setTimeout(open, Math.min(1000 * 2 ** retries, 15000))
    }

    async function open() {
      try {
        csrf ||= await fetchCsrfToken()
        let id = loadConversationId(owner)
        if (!id) {
          id = await createConversation(csrf)
          saveConversationId(owner, id)
        }
        let ticket
        try {
          ticket = await getTicket(id, csrf)
        } catch (err) {
          // The remembered conversation is gone or belongs to someone else: start a new one.
          if (!(err instanceof ApiError) || (err.status !== 403 && err.status !== 404)) throw err
          clearConversationId(owner)
          id = await createConversation(csrf)
          saveConversationId(owner, id)
          ticket = await getTicket(id, csrf)
        }
        if (cancelled) return

        socket = new WebSocket(socketUrl(ticket.wsPath, ticket.ticket))
        socketRef.current = socket
        socket.onopen = () => {
          retries = 0
          report('open')
        }
        socket.onmessage = (event) => {
          let data: { type?: string; messages?: Record<string, unknown>[]; message?: Record<string, unknown>; detail?: string }
          try {
            data = JSON.parse(String(event.data))
          } catch {
            return
          }
          if (data.type === 'history' && data.messages) addMessages(data.messages.map(normaliseMessage))
          else if (data.type === 'message' && data.message) {
            addMessages([normaliseMessage(data.message)])
            report('open') // clears an earlier "not sent" error
          }
          else if (data.type === 'error') report('open', data.detail ?? 'Your message was not sent.')
        }
        socket.onclose = (closeEvent) => {
          socketRef.current = null
          // 4401 / 4403: the server refused this conversation. Forget it so the retry makes a new one.
          if (closeEvent.code === 4401 || closeEvent.code === 4403) clearConversationId(owner)
          scheduleRetry()
        }
      } catch (err) {
        if (cancelled) return
        // Staff accounts cannot chat (403 on create); retrying would not help.
        if (err instanceof ApiError && err.status === 403) return report('error', err.message)
        scheduleRetry()
      }
    }

    void open()
    return () => {
      cancelled = true
      clearTimeout(timer)
      socket?.close()
      socketRef.current = null
    }
  }, [owner, active, attempt])

  /** Sends a message. Returns false when the socket is not open (the text stays in the input). */
  const send = useCallback((text: string) => {
    const socket = socketRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN) return false
    socket.send(JSON.stringify({ text: text.trim() }))
    return true
  }, [])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  const current = connection?.owner === owner ? connection : undefined
  return {
    status: (active ? (current?.status ?? 'connecting') : 'connecting') as ChatStatus,
    error: current?.error,
    messages: log.owner === owner ? log.messages : [],
    send,
    retry,
  }
}
