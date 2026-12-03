import { api } from '@/lib/api'

export interface ChatMessage {
  id: number
  conversation_id: string
  sender_role: string
  text: string
  created_at: string
}

export type ChatEvent =
  | { type: 'history'; messages: ChatMessage[] }
  | { type: 'message'; message: ChatMessage }
  | { type: 'error'; detail: string }

export interface SupportConversation {
  id: string
  customer: string | null
  last_activity: string
}

async function csrfHeaders() {
  const { csrf_token } = await api<{ csrf_token: string }>('/api/support/csrf')
  return { 'X-CSRFToken': csrf_token }
}

export async function openConversation(guest: boolean) {
  return api<{ id: string }>('/api/support/conversations', {
    method: 'POST',
    json: {},
    headers: guest ? await csrfHeaders() : undefined,
  })
}

export async function connectToConversation(id: string, guest: boolean) {
  const { ticket, ws_path } = await api<{ ticket: string; ws_path: string }>(
    `/api/support/conversations/${encodeURIComponent(id)}/ticket`,
    {
      method: 'POST',
      json: {},
      headers: guest ? await csrfHeaders() : undefined,
    },
  )

  const base = import.meta.env.VITE_API_BASE_URL || window.location.origin
  const url = new URL(ws_path, base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('ticket', ticket)

  return new WebSocket(url)
}

export function listSupportConversations(signal: AbortSignal) {
  return api<SupportConversation[]>('/api/manage/support/conversations', { signal })
}