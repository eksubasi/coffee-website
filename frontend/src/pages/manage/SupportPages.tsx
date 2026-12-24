import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { ChatPanel } from '@/components/support/ChatPanel'
import { Button } from '@/components/ui/button'
import { useAsync } from '@/lib/use-async'
import { formatPrice } from '@/lib/utils'
import {
  getSupportContext,
  listSupportConversations,
  changeSupportConversation,
  connectToSupportQueue,
  type SupportConversation,
} from '@/lib/support-chat'

export function SupportListPage() {
  const [conversations, setConversations] = useState<SupportConversation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [pending, setPending] = useState(false)
  const currentRequest = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    currentRequest.current?.abort()
    const request = new AbortController()
    currentRequest.current = request

    try {
      const result = await listSupportConversations(request.signal)
      if (!request.signal.aborted) {
        setConversations(result)
        setError('')
      }
    } catch (reason) {
      if (!request.signal.aborted) {
        setError(reason instanceof Error ? reason.message : 'Could not load chats.')
      }
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let socket: WebSocket | undefined
    let retry: number | undefined

    function reconnect() {
      if (!controller.signal.aborted) {
        retry = window.setTimeout(() => { void connect() }, 3000)
      }
    }

    async function connect() {
      try {
        const connection = await connectToSupportQueue(controller.signal)
        if (controller.signal.aborted) {
          connection.close()
          return
        }

        socket = connection
        connection.onopen = () => { void load() }
        connection.onmessage = () => { void load() }
        connection.onclose = reconnect
      } catch {
        reconnect()
      }
    }

    const initialLoad = window.setTimeout(() => { void load() }, 0)
    void connect()

    return () => {
      controller.abort()
      currentRequest.current?.abort()
      window.clearTimeout(retry)
      socket?.close()
      window.clearTimeout(initialLoad)
    }
  }, [load])

  async function act(id: string, action: 'claim' | 'release' | 'close') {
    setPending(true)
    setActionError('')

    try {
      await changeSupportConversation(id, action)
    } catch (reason) {
      setActionError(
        reason instanceof Error ? reason.message : 'Could not update this chat.',
      )
    } finally {
      await load()
      setPending(false)
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Support chats</h1>
      {loading && <p role="status">Loading chats…</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {actionError && <p role="alert" className="text-destructive">{actionError}</p>}

      {(['open', 'active'] as const).map((status) => {
        const rows = conversations.filter((conversation) => conversation.status === status)

        return (
          <section key={status} className="space-y-2">
            <h2 className="text-lg font-semibold">
              {status === 'open' ? 'Open queue' : 'My active chats'}
            </h2>
            {!loading && !error && rows.length === 0 && <p>No chats.</p>}

            <ul className="space-y-2">
              {rows.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
                >
                  <div>
                    <Link className="font-semibold underline" to={`/manage/support/${row.id}`}>
                      {row.customer || 'Guest'}
                    </Link>
                    <p className="text-sm text-muted-foreground">
                      {new Date(row.last_activity).toLocaleString()}
                    </p>
                  </div>

                  {status === 'open' ? (
                    <Button disabled={pending} onClick={() => void act(row.id, 'claim')}>
                      Claim
                    </Button>
                  ) : (
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        disabled={pending}
                        onClick={() => void act(row.id, 'release')}
                      >
                        Release
                      </Button>
                      <Button
                        variant="outline"
                        disabled={pending}
                        onClick={() => void act(row.id, 'close')}
                      >
                        Close
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )
      })}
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