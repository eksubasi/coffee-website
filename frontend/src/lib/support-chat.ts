import { api, apiAttachmentBlob } from '@/lib/api'


export interface ChatAttachment {
  id: number
  name: string
  content_type: string
}

export interface ChatMessage {
  id: number
  conversation_id: string
  sender_role: string
  text: string
  created_at: string
  attachment?: ChatAttachment | null
}

export type ChatEvent =
  | { type: 'history'; messages: ChatMessage[] }
  | { type: 'message'; message: ChatMessage }
  | { type: 'error'; detail: string }

export interface SupportConversation {
  id: string
  customer: string | null
  last_activity: string
  status: 'open' | 'active'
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

  return openSupportSocket(ws_path, ticket)
}

export async function connectToSupportQueue(signal: AbortSignal) {
  const { ticket, ws_path } = await api<{ ticket: string; ws_path: string }>(
    '/api/manage/support/queue/ticket',
    { method: 'POST', signal },
  )

  return openSupportSocket(ws_path, ticket)
}

export function changeSupportConversation(
  id: string,
  action: 'claim' | 'release' | 'close',
) {
  return api<void>(
    `/api/manage/support/conversations/${encodeURIComponent(id)}/${action}`,
    { method: 'POST' },
  )
}

function openSupportSocket(path: string, ticket: string) {
  const base = import.meta.env.VITE_API_BASE_URL || window.location.origin
  const url = new URL(path, base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('ticket', ticket)

  return new WebSocket(url)
}

export function listSupportConversations(signal: AbortSignal) {
  return api<SupportConversation[]>('/api/manage/support/conversations', { signal })
}

export interface SupportContext {
    customer: { name: string; email: string } | null
    cart: {
      items: {
        product: number
        product_name: string
        quantity: number
        total_price: string
      }[]
      total_price: string
    } | null
    orders: {
      id: number
      /** Display label, e.g. "In transit". */
      status: string
      /** processing | in-transit | delivered | cancelled | refunded */
      status_code?: string
      total: string
      created_at: string
      items?: { product_name: string; quantity: number; delivered: boolean; delivered_at: string | null }[]
    }[]
    wishlist: { product_id: number; name: string }[]
  }
  
  export function getSupportContext(id: string) {
    return api<SupportContext>(
      `/api/support/conversations/${encodeURIComponent(id)}/context`,
    )
  }
  export async function uploadSupportAttachment(id: string, file: File, guest: boolean) {
    const body = new FormData()
    body.append('conversation_id', id)
    body.append('file', file)

    return api<{ id: number }>('/api/support/attachments', {
      method: 'POST',
      body,
      headers: guest ? await csrfHeaders() : undefined,
    })
  }

  export function downloadSupportAttachment(id: number) {
    return apiAttachmentBlob(`/api/support/attachments/${id}`)
  }