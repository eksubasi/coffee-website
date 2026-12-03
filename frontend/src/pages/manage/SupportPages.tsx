import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { ChatPanel } from '@/components/support/ChatPanel'
import {
  listSupportConversations,
  type SupportConversation,
} from '@/lib/support-chat'

export function SupportListPage() {
  const [conversations, setConversations] = useState<SupportConversation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined

    async function load() {
      try {
        const result = await listSupportConversations(controller.signal)
        if (!controller.signal.aborted) {
          setConversations(result)
          setError('')
        }
      } catch (reason) {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : 'Could not load chats.')
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
          timer = window.setTimeout(load, 3000)
        }
      }
    }

    void load()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [])

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Support chats</h1>
      {loading && <p role="status">Loading chats…</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {!loading && !error && conversations.length === 0 && <p>No conversations yet.</p>}
      <ul className="space-y-2">
        {conversations.map((conversation) => (
          <li key={conversation.id}>
            <Link
              className="block rounded-md border p-3 hover:bg-muted"
              to={`/manage/support/${conversation.id}`}
            >
              <strong>{conversation.customer || 'Guest'}</strong>
              <p className="text-sm text-muted-foreground">
                {new Date(conversation.last_activity).toLocaleString()}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function SupportConversationPage() {
  const { id } = useParams()

  return (
    <div className="space-y-4">
      <Link className="underline" to="/manage/support">Back to support chats</Link>
      <h1 className="text-2xl font-semibold">Conversation</h1>
      {id && <ChatPanel key={id} id={id} guest={false} />}
    </div>
  )
}