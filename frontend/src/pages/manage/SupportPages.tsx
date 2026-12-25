import { CheckCircle2, ChevronLeft, Clock, Headset, Heart, MessageSquare, Package, RefreshCw, ShoppingCart, UserRound, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { EmptyState } from '@/components/common/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { DataTable, type Column } from '@/components/manage/DataTable'
import { ChatPanel } from '@/components/support/ChatPanel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ApiError } from '@/lib/api'
import {
  changeSupportConversation,
  getSupportContext,
  listSupportConversations,
  type SupportContext,
  type SupportConversation,
} from '@/lib/support-chat'
import { toast } from '@/lib/toast'
import { timeAgo, useSupportQueue } from '@/lib/use-support-queue'
import { cn, formatPrice } from '@/lib/utils'

type Action = 'claim' | 'release' | 'close'

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError && e.status !== 0 ? e.message : fallback)

/** Loads the queue (open chats + the agent's own active chats) and keeps it fresh over the queue socket. */
function useConversations(onEvent?: () => void) {
  const [conversations, setConversations] = useState<SupportConversation[]>()
  const [error, setError] = useState<string>()
  const current = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    current.current?.abort()
    const request = new AbortController()
    current.current = request
    try {
      const rows = await listSupportConversations(request.signal)
      if (!request.signal.aborted) {
        setConversations(rows)
        setError(undefined)
      }
    } catch (e) {
      if (!request.signal.aborted) setError(errorText(e, 'Could not load the chats.'))
    }
  }, [])

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0)
    return () => {
      window.clearTimeout(first)
      current.current?.abort()
    }
  }, [load])

  const live = useSupportQueue(() => {
    void load()
    onEvent?.()
  })
  return { conversations, error, live, reload: load }
}

function LiveBadge({ live }: { live: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
      <span className={cn('inline-block size-2 rounded-full', live ? 'animate-pulse bg-success' : 'bg-muted-foreground/40')} aria-hidden="true" />
      {live ? 'Live' : 'Reconnecting…'}
    </span>
  )
}

/**
 * /manage/support — the support agent's dashboard (KAN-117, Req 13): the open queue, which
 * updates live, and the agent's own active chats. Claiming is atomic on the server (KAN-86), so
 * two agents can't take the same chat; claiming opens the conversation straight away.
 */
export function SupportListPage() {
  const navigate = useNavigate()
  const { conversations, error, live, reload } = useConversations()
  const [pending, setPending] = useState<string>()
  const [toClose, setToClose] = useState<SupportConversation>()

  async function act(row: SupportConversation, action: Action) {
    setPending(row.id)
    try {
      await changeSupportConversation(row.id, action)
      if (action === 'claim') {
        navigate(`/manage/support/${row.id}`)
        return
      }
      toast.success(action === 'release' ? 'Chat returned to the queue.' : 'Chat closed.')
    } catch (e) {
      toast.error(errorText(e, 'Could not update this chat.'))
    } finally {
      setPending(undefined)
      void reload()
    }
  }

  const open = (conversations ?? []).filter((c) => c.status === 'open')
  const mine = (conversations ?? []).filter((c) => c.status === 'active')

  const customerCell = (c: SupportConversation) => (
    <div className="flex items-center gap-2">
      <span className="rounded-full bg-secondary p-1.5 text-primary">
        <UserRound className="size-4" aria-hidden="true" />
      </span>
      <div>
        <p className="font-medium">{c.customer ?? 'Guest'}</p>
        <p className="text-xs text-muted-foreground">{c.customer ? 'Logged in' : 'Not logged in'}</p>
      </div>
    </div>
  )
  const activityCell = (c: SupportConversation) => (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-sm" title={new Date(c.last_activity).toLocaleString()}>
      <Clock className="size-3.5 text-muted-foreground" aria-hidden="true" /> {timeAgo(c.last_activity)}
    </span>
  )

  const queueColumns: Column<SupportConversation>[] = [
    { id: 'customer', header: 'Customer', sortValue: (c) => c.customer ?? '', cell: customerCell },
    { id: 'activity', header: 'Last message', sortValue: (c) => c.last_activity, cell: activityCell },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      cell: (c) => (
        <Button size="sm" disabled={pending === c.id} onClick={() => void act(c, 'claim')} aria-label={`Claim chat with ${c.customer ?? 'guest'}`}>
          <Headset aria-hidden="true" /> Claim
        </Button>
      ),
    },
  ]

  const mineColumns: Column<SupportConversation>[] = [
    { id: 'customer', header: 'Customer', sortValue: (c) => c.customer ?? '', cell: customerCell },
    { id: 'activity', header: 'Last message', sortValue: (c) => c.last_activity, cell: activityCell },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      cell: (c) => (
        <div className="flex justify-end gap-1">
          <Button asChild size="sm">
            <Link to={`/manage/support/${c.id}`}>
              <MessageSquare aria-hidden="true" /> Open
            </Link>
          </Button>
          <Button size="sm" variant="outline" disabled={pending === c.id} onClick={() => void act(c, 'release')}>
            Release
          </Button>
          <Button size="sm" variant="ghost" disabled={pending === c.id} onClick={() => setToClose(c)} aria-label={`Close chat with ${c.customer ?? 'guest'}`}>
            <X aria-hidden="true" />
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="type-title">Support chats</h1>
          <p className="type-caption">Claim a chat from the queue to reply. The list updates by itself.</p>
        </div>
        <LiveBadge live={live} />
      </div>

      {error && !conversations ? (
        <ErrorState message={error} onRetry={() => void reload()} />
      ) : (
        <>
          <section className="space-y-3" aria-labelledby="mine-heading">
            <h2 id="mine-heading" className="type-heading">
              My active chats {conversations && <span className="text-muted-foreground">({mine.length})</span>}
            </h2>
            <DataTable
              caption="My active chats"
              columns={mineColumns}
              rows={mine}
              rowKey={(c) => c.id}
              loading={!conversations}
              initialSort={{ columnId: 'activity', direction: 'desc' }}
              empty={<p className="py-4 text-center text-sm text-muted-foreground">You have no active chats. Claim one below.</p>}
            />
          </section>

          <section className="space-y-3" aria-labelledby="queue-heading">
            <h2 id="queue-heading" className="type-heading">
              Waiting in the queue {conversations && <span className="text-muted-foreground">({open.length})</span>}
            </h2>
            <DataTable
              caption="Open chats waiting for an agent"
              columns={queueColumns}
              rows={open}
              rowKey={(c) => c.id}
              loading={!conversations}
              initialSort={{ columnId: 'activity', direction: 'asc' }}
              empty={<EmptyState icon={Headset} title="Nobody is waiting" hint="New chats appear here as soon as a customer writes." />}
            />
          </section>
        </>
      )}

      <ConfirmDialog
        open={toClose !== undefined}
        onOpenChange={(o) => !o && setToClose(undefined)}
        title={`Close the chat with ${toClose?.customer ?? 'this guest'}?`}
        description="Close it once the question is answered. If the customer writes again, a new chat starts."
        confirmLabel="Close chat"
        onConfirm={() => (toClose ? act(toClose, 'close') : undefined)}
      />
    </div>
  )
}

/**
 * /manage/support/:id — two panes: the chat on the left, the customer's context on the right
 * (KAN-117 + KAN-88). The panel refreshes on its own when a guest logs in mid-chat.
 */
export function SupportConversationPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [refreshKey, setRefreshKey] = useState(0)
  // Any queue event (claim, release, a guest logging in...) may change this chat: refresh the panel too.
  const { conversations, live, reload } = useConversations(() => setRefreshKey((k) => k + 1))
  const [busy, setBusy] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)

  const row = conversations?.find((c) => c.id === id)
  const status: 'mine' | 'open' | 'other' | 'loading' = !conversations ? 'loading' : !row ? 'other' : row.status === 'active' ? 'mine' : 'open'

  async function act(action: Action) {
    setBusy(true)
    try {
      await changeSupportConversation(id, action)
      if (action === 'claim') toast.success('Chat claimed. You can reply now.')
      else {
        toast.success(action === 'release' ? 'Chat returned to the queue.' : 'Chat closed.')
        navigate('/manage/support')
        return
      }
    } catch (e) {
      toast.error(errorText(e, 'Could not update this chat.'))
      throw e
    } finally {
      setBusy(false)
      void reload()
    }
  }

  return (
    <div className="space-y-4">
      <Link to="/manage/support" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary">
        <ChevronLeft className="size-4" aria-hidden="true" /> All support chats
      </Link>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="type-title">{row?.customer ?? (status === 'loading' ? 'Conversation' : 'Guest')}</h1>
          <div className="flex items-center gap-3">
            {status === 'mine' && <Badge variant="outline" className="border-success/30 bg-success/10 text-success">Assigned to you</Badge>}
            {status === 'open' && <Badge variant="outline" className="border-warning/30 bg-warning/10 text-warning">Waiting in queue</Badge>}
            {status === 'other' && <Badge variant="outline">Closed or taken by another agent</Badge>}
            <LiveBadge live={live} />
          </div>
        </div>
        <div className="flex gap-2">
          {status === 'open' && (
            <Button disabled={busy} onClick={() => void act('claim').catch(() => undefined)}>
              <Headset aria-hidden="true" /> Claim
            </Button>
          )}
          {status === 'mine' && (
            <>
              <Button variant="outline" disabled={busy} onClick={() => void act('release').catch(() => undefined)}>
                Release
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => setConfirmClose(true)}>
                <CheckCircle2 aria-hidden="true" /> Close chat
              </Button>
            </>
          )}
        </div>
      </div>

      {id && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section className="rounded-xl border bg-card p-4" aria-label="Chat">
            <ChatPanel
              key={id}
              id={id}
              guest={false}
              viewer="agent"
              canSend={status === 'mine'}
              sendHint={status === 'open' ? 'Claim this chat to reply.' : 'Only the agent who claimed this chat can reply.'}
              logClassName="h-[50vh] max-h-none"
            />
          </section>
          <CustomerContextPanel id={id} refreshKey={refreshKey} />
        </div>
      )}

      <ConfirmDialog
        open={confirmClose}
        onOpenChange={setConfirmClose}
        title="Close this chat?"
        description="Close it once the question is answered. If the customer writes again, a new chat starts."
        confirmLabel="Close chat"
        onConfirm={() => act('close')}
      />
    </div>
  )
}

const ORDER_STATUS_STYLE: Record<string, string> = {
  processing: 'border-warning/30 bg-warning/10 text-warning',
  'in-transit': 'border-accent-strong/30 bg-accent/10 text-accent-strong',
  delivered: 'border-success/30 bg-success/10 text-success',
  cancelled: 'border-destructive/30 bg-destructive/10 text-destructive',
  refunded: 'border-border bg-muted text-muted-foreground',
}

function PanelSection({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 border-t pt-3 first:border-t-0 first:pt-0">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <span className="text-accent-strong">{icon}</span>
        {title}
      </h3>
      {children}
    </section>
  )
}

/** Right-hand panel (KAN-88): who the customer is, their cart, recent orders with delivery status, wishlist. */
function CustomerContextPanel({ id, refreshKey }: { id: string; refreshKey: number }) {
  const [data, setData] = useState<SupportContext>()
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let cancelled = false
    getSupportContext(id)
      .then((next) => {
        if (cancelled) return
        setData(next)
        setError(undefined)
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(errorText(e, 'Could not load the customer details.'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id, refreshKey, nonce])

  return (
    <aside aria-label="Customer context" className="space-y-4 rounded-xl border bg-card p-4 lg:sticky lg:top-20" data-testid="customer-context">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Customer</h2>
        <Button type="button" variant="ghost" size="icon-sm" onClick={() => setNonce((n) => n + 1)} aria-label="Refresh customer details">
          <RefreshCw aria-hidden="true" />
        </Button>
      </div>

      {loading && !data ? (
        <div className="space-y-2" aria-label="Loading customer details">
          <Skeleton className="h-10" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      ) : error && !data ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : !data?.customer ? (
        <div className="rounded-lg bg-muted/60 p-4 text-sm" data-testid="guest-placeholder">
          <p className="font-medium">Guest</p>
          <p className="mt-1 text-muted-foreground">
            This visitor isn’t logged in. If they log in during the chat, their profile, cart, orders and wishlist appear here automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <PanelSection icon={<UserRound className="size-4" aria-hidden="true" />} title="Profile">
            <p className="font-medium">{data.customer.name || data.customer.email}</p>
            {data.customer.name && <p className="break-all text-muted-foreground">{data.customer.email}</p>}
          </PanelSection>

          <PanelSection icon={<ShoppingCart className="size-4" aria-hidden="true" />} title="Cart">
            {data.cart && data.cart.items.length > 0 ? (
              <>
                <ul className="space-y-1">
                  {data.cart.items.map((item) => (
                    <li key={item.product} className="flex justify-between gap-2">
                      <span>
                        {item.quantity} × {item.product_name}
                      </span>
                      <span className="tabular-nums">{formatPrice(Number(item.total_price))}</span>
                    </li>
                  ))}
                </ul>
                <p className="flex justify-between border-t pt-1 font-medium">
                  <span>Total</span>
                  <span className="tabular-nums">{formatPrice(Number(data.cart.total_price))}</span>
                </p>
              </>
            ) : (
              <p className="text-muted-foreground">Cart is empty.</p>
            )}
          </PanelSection>

          <PanelSection icon={<Package className="size-4" aria-hidden="true" />} title="Recent orders">
            {data.orders.length > 0 ? (
              <ul className="space-y-3">
                {data.orders.map((order) => (
                  <li key={order.id} className="rounded-lg border p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">#{order.id}</span>
                      <Badge variant="outline" className={ORDER_STATUS_STYLE[order.status_code ?? ''] ?? ''}>
                        {order.status}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {new Date(order.created_at).toLocaleDateString()} · {formatPrice(Number(order.total))}
                    </p>
                    {order.items && order.items.length > 0 && (
                      <ul className="mt-2 space-y-0.5 text-xs">
                        {order.items.map((item, i) => (
                          <li key={i} className="flex justify-between gap-2">
                            <span>
                              {item.quantity} × {item.product_name}
                            </span>
                            <span className={item.delivered ? 'text-success' : 'text-muted-foreground'}>
                              {item.delivered ? 'Delivered' : 'Not delivered yet'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No orders yet.</p>
            )}
          </PanelSection>

          <PanelSection icon={<Heart className="size-4" aria-hidden="true" />} title="Wishlist">
            {data.wishlist.length > 0 ? (
              <ul className="flex flex-wrap gap-1.5">
                {data.wishlist.map((item) => (
                  <li key={item.product_id} className="rounded-full bg-secondary px-2.5 py-1 text-xs">
                    {item.name}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">Wishlist is empty.</p>
            )}
          </PanelSection>
        </div>
      )}
    </aside>
  )
}
