/**
 * Support chat (KAN-116). Backend contract (backend/chat, KAN-51):
 *   GET  /api/support/csrf                         sets the csrftoken cookie, returns {csrf_token}
 *   POST /api/support/conversations                {} -> 201 {id}. Guests need the X-CSRFToken header,
 *                                                  customers use their access token. Staff get 403.
 *   POST /api/support/conversations/<id>/ticket    {} -> {ticket, expires_in: 60, ws_path}
 *   WebSocket  <ws_path>?ticket=<ticket>           server sends {type:"history", messages} first, then
 *                                                  {type:"message", message} and {type:"error", detail};
 *                                                  client sends {text} (1-2000 characters, text only).
 * A message is {id, conversation_id, sender_role: guest | customer | support_agent, text, created_at}.
 */
import { api } from '@/lib/api'

export const CHAT_MAX_LENGTH = 2000

const BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')
const STORAGE_KEY = 'brewnook-chat'

export interface ChatMessage {
  id: number
  senderRole: string
  text: string
  createdAt: string
}

export type ChatStatus = 'connecting' | 'open' | 'reconnecting' | 'closed' | 'error'

export function normaliseMessage(raw: Record<string, unknown>): ChatMessage {
  return {
    id: Number(raw.id),
    senderRole: String(raw.sender_role ?? ''),
    text: String(raw.text ?? ''),
    createdAt: String(raw.created_at ?? ''),
  }
}

/** Messages typed by the visitor (guest or customer); everything else comes from support. */
export const isFromSupport = (message: ChatMessage) => message.senderRole === 'support_agent'

/** Adds new messages to the list, ignoring ones we already have, oldest first. */
export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map((m) => [m.id, m]))
  for (const message of incoming) byId.set(message.id, message)
  return [...byId.values()].sort((a, b) => a.id - b.id)
}

/** Same rule as the server: 1 to 2000 characters after trimming. */
export function chatProblem(text: string): string | undefined {
  const trimmed = text.trim()
  if (!trimmed) return 'Write a message first.'
  if (trimmed.length > CHAT_MAX_LENGTH) return `Keep it under ${CHAT_MAX_LENGTH} characters.`
  return undefined
}

export async function fetchCsrfToken(): Promise<string> {
  return (await api<{ csrf_token: string }>('/api/support/csrf')).csrf_token
}

const csrfHeaders = (csrf: string) => ({ 'X-CSRFToken': csrf })

export async function createConversation(csrf: string): Promise<string> {
  const data = await api<{ id: string }>('/api/support/conversations', { method: 'POST', json: {}, headers: csrfHeaders(csrf) })
  return data.id
}

export async function getTicket(conversationId: string, csrf: string): Promise<{ ticket: string; wsPath: string }> {
  const data = await api<{ ticket: string; ws_path: string }>(`/api/support/conversations/${encodeURIComponent(conversationId)}/ticket`, {
    method: 'POST',
    json: {},
    headers: csrfHeaders(csrf),
  })
  return { ticket: data.ticket, wsPath: data.ws_path }
}

/** ws:// or wss:// URL of the chat socket. Uses the API host when VITE_API_BASE_URL is set. */
export function socketUrl(wsPath: string, ticket: string, base: { apiBase?: string; origin?: string } = {}): string {
  const origin = base.apiBase ?? (BASE_URL || (base.origin ?? window.location.origin))
  const url = new URL(wsPath, origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('ticket', ticket)
  return url.toString()
}

// The conversation id is remembered per visitor, so a page reload shows the same history.
type Stored = Record<string, string>

function readStore(): Stored {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Stored
  } catch {
    return {}
  }
}

export function loadConversationId(owner: string): string | undefined {
  return readStore()[owner]
}

export function saveConversationId(owner: string, id: string) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readStore(), [owner]: id }))
  } catch {
    /* private mode: the chat still works, it just starts fresh after a reload */
  }
}

export function clearConversationId(owner: string) {
  try {
    const { [owner]: _removed, ...rest } = readStore()
    void _removed
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rest))
  } catch {
    /* ignore */
  }
}
