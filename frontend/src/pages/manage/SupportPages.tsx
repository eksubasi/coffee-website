import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { ChatPanel } from '@/components/support/ChatPanel'
import { Button } from '@/components/ui/button'
import { useAsync } from '@/lib/use-async'
import { formatPrice } from '@/lib/utils'
import {
  getSupportContext,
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
        <Link className="underline" to="/manage/support">
          Back to support chats
        </Link>
        <h1 className="text-2xl font-semibold">Conversation</h1>
  
        {id && (
          <div className="grid gap-4 lg:grid-cols-2">
            <ChatPanel key={id} id={id} guest={false} />
            <CustomerContextPanel id={id} />
          </div>
        )}
      </div>
    )
  }
function CustomerContextPanel({ id }: { id: string }) {
	const { data, error, loading, reload } = useAsync(() => getSupportContext(id), [id])

	return (
		<aside aria-label="Customer context" className="space-y-4 rounded-lg border p-4">
			<div className="flex items-center justify-between gap-2">
				<h2 className="font-semibold">Customer context</h2>
				<Button type="button" variant="outline" onClick={reload} disabled={loading}>
					Refresh
				</Button>
			</div>

			{loading && <p role="status">Loading customer details…</p>}
			{error && <p role="alert" className="text-destructive">{error.message}</p>}
			{data && !data.customer && <p>This is a guest conversation.</p>}

			{data?.customer && (
				<>
					<section>
						<h3 className="font-medium">Profile</h3>
						<p>{data.customer.name || data.customer.email}</p>
						{data.customer.name && <p className="break-all">{data.customer.email}</p>}
					</section>

					<section>
						<h3 className="font-medium">Current cart</h3>
						{data.cart && data.cart.items.length > 0 ? (
							<>
								<ul>
									{data.cart.items.map((item) => (
										<li key={item.product}>
											{item.quantity} × {item.product_name} · {formatPrice(Number(item.total_price))}
										</li>
									))}
								</ul>
								<p>Total: {formatPrice(Number(data.cart.total_price))}</p>
							</>
						) : <p>Cart is empty.</p>}
					</section>

					<section>
						<h3 className="font-medium">Recent orders</h3>
						{data.orders.length > 0 ? (
							<ul>
								{data.orders.map((order) => (
									<li key={order.id}>
										#{order.id} · {order.status} · {formatPrice(Number(order.total))}
										{' · '}{new Date(order.created_at).toLocaleDateString()}
									</li>
								))}
							</ul>
						) : <p>No orders yet.</p>}
					</section>

					<section>
						<h3 className="font-medium">Wishlist</h3>
						{data.wishlist.length > 0 ? (
							<ul>
								{data.wishlist.map((item) => <li key={item.product_id}>{item.name}</li>)}
							</ul>
						) : <p>Wishlist is empty.</p>}
					</section>
				</>
			)}
		</aside>
	)
}