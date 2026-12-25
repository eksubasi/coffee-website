import { MessageCircle, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ChatPanel } from '@/components/support/ChatPanel'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/context/auth-context'
import { openConversation } from '@/lib/support-chat'

const PENDING_GUEST_CHAT_KEY = 'brewnook.support.pendingGuestChat'

export function SupportWidget() {
  const { status, user } = useAuth()
  if (status === 'loading' || (user && user.role !== 'customer')) return null

  return <CustomerChat key={user ? `customer-${user.id}` : 'guest'} guest={!user} />
}

function CustomerChat({ guest }: { guest: boolean }) {
  const [resumeOnMount] = useState(() => !guest && sessionStorage.getItem(PENDING_GUEST_CHAT_KEY) === '1',)
  const [open, setOpen] = useState(resumeOnMount)
  const [id, setId] = useState<string>()
  const [loading, setLoading] = useState(resumeOnMount)
  const [error, setError] = useState('')

  async function startChat() {
    setLoading(true)
    setError('')
    try {
      const response = await openConversation(guest)
      setId(response.id)
      if (guest) {
        sessionStorage.setItem(PENDING_GUEST_CHAT_KEY, '1')
      } else {
        sessionStorage.removeItem(PENDING_GUEST_CHAT_KEY)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not start a chat.')
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    if (!resumeOnMount) return

    let cancelled = false

    void openConversation(false)
      .then((response) => {
        if (cancelled) return
        sessionStorage.removeItem(PENDING_GUEST_CHAT_KEY)
        setId(response.id)
      })
      .catch((reason: unknown) => {
        if (cancelled) return
        setError(
          reason instanceof Error ? reason.message : 'Could not resume the chat.',
        )
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [resumeOnMount])

  return (
    <aside aria-label="Customer support" className="fixed right-4 bottom-4 z-50">
      {open && (
        <section
          id="support-chat-panel"
          className="mb-2 w-80 max-w-[calc(100vw-2rem)] space-y-3 rounded-lg border bg-background p-4 shadow-lg"
        >
          <h2 className="font-semibold">Customer support</h2>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {id ? (
            <ChatPanel key={id} id={id} guest={guest} />
          ) : (
            <Button type="button" onClick={startChat} disabled={loading}>
              {loading ? 'Opening…' : 'Start chat'}
            </Button>
          )}
        </section>
      )}
      <Button
        type="button"
        aria-expanded={open}
        aria-label={open ? 'Close support' : 'Chat with support'}
        onClick={() => setOpen((current) => !current)}
        className="ml-auto flex rounded-full shadow-lg max-sm:size-12 max-sm:p-0"
      >
        {open ? <X aria-hidden="true" /> : <MessageCircle aria-hidden="true" />}
        {/* Phones get a round icon button, so it doesn't cover the page text. */}
        <span className="max-sm:sr-only">{open ? 'Close support' : 'Chat with support'}</span>
      </Button>
    </aside>
  )
}