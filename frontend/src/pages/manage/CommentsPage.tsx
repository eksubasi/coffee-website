import { Check, ExternalLink, MessageSquareText, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import { EmptyState } from '@/components/common/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ApiError } from '@/lib/api'
import {
  formatDateTime,
  listComments,
  reviewComment,
  type CommentStatus,
  type ModeratedComment,
} from '@/lib/manage-orders'
import { toast } from '@/lib/toast'
import { useAsync } from '@/lib/use-async'
import { cn } from '@/lib/utils'

const TABS: { value: CommentStatus; label: string }[] = [
  { value: 'pending', label: 'Waiting' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
]

const STATUS_STYLE: Record<CommentStatus, string> = {
  pending: 'border-warning/30 bg-warning/10 text-warning',
  approved: 'border-success/30 bg-success/10 text-success',
  rejected: 'border-destructive/30 bg-destructive/10 text-destructive',
}

/**
 * /manage/comments — comment moderation for product managers (KAN-61, Req 12).
 * Comments are hidden from the store until approved; ratings are published straight away and
 * are not moderated. A manager can change their mind later (approve a rejected comment, or the reverse).
 */
export function CommentsPage() {
  const [tab, setTab] = useState<CommentStatus>('pending')
  const comments = useAsync(() => listComments(tab), [tab])
  // Comments decided on this tab: they leave the list at once, without reloading it.
  const [decided, setDecided] = useState<Record<number, CommentStatus>>({})
  const [busy, setBusy] = useState<number>()

  const visible = (comments.data ?? []).filter((c) => (decided[c.id] ?? c.status) === tab)

  async function decide(comment: ModeratedComment, decision: 'approve' | 'reject') {
    setBusy(comment.id)
    try {
      const saved = await reviewComment(comment.id, decision)
      setDecided((d) => ({ ...d, [saved.id]: saved.status }))
      toast.success(
        decision === 'approve'
          ? `Approved. The comment now shows on ${saved.productName}.`
          : 'Rejected. Customers won’t see this comment.',
      )
    } catch (e) {
      toast.error(e instanceof ApiError && e.status !== 0 ? e.message : 'Could not save your decision.')
    } finally {
      setBusy(undefined)
    }
  }

  function switchTab(next: CommentStatus) {
    setTab(next)
    setDecided({})
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="type-title">Comments</h1>
          <p className="type-caption">Customers’ comments appear in the store only after you approve them.</p>
        </div>
        <div role="tablist" aria-label="Comment status" className="inline-flex rounded-lg border bg-card p-1">
          {TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              onClick={() => switchTab(t.value)}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                tab === t.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
              {t.value === tab && comments.data && <span className="ml-1.5 tabular-nums opacity-80">{visible.length}</span>}
            </button>
          ))}
        </div>
      </div>

      {comments.error ? (
        <ErrorState message="We couldn't load the comments." onRetry={comments.reload} />
      ) : comments.loading ? (
        <div className="space-y-3" aria-label="Loading comments">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={MessageSquareText}
          title={tab === 'pending' ? 'No comments waiting' : `No ${tab} comments`}
          hint={tab === 'pending' ? 'New comments from customers will show up here.' : undefined}
        />
      ) : (
        <ul className="space-y-3" role="tabpanel" aria-label={`${tab} comments`}>
          {visible.map((c) => (
            <li key={c.id} className="rounded-xl border bg-card p-5" data-testid="moderation-comment">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <Link
                    to={`/product/${c.productId}`}
                    className="inline-flex items-center gap-1 font-medium hover:text-primary hover:underline"
                  >
                    {c.productName} <ExternalLink className="size-3.5" aria-hidden="true" />
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {c.customerEmail} · {formatDateTime(c.createdAt)}
                  </p>
                </div>
                <Badge variant="outline" className={STATUS_STYLE[c.status]}>
                  {TABS.find((t) => t.value === c.status)?.label ?? c.status}
                </Badge>
              </div>

              <p className="mt-3 whitespace-pre-line text-sm leading-relaxed">{c.text}</p>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3">
                <p className="text-xs text-muted-foreground">
                  {c.reviewedByEmail ? `Last reviewed by ${c.reviewedByEmail}, ${formatDateTime(c.reviewedAt)}` : 'Not reviewed yet'}
                </p>
                <div className="flex gap-2">
                  {c.status !== 'rejected' && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy === c.id}
                      onClick={() => void decide(c, 'reject')}
                      aria-label={`Reject comment by ${c.customerEmail} on ${c.productName}`}
                    >
                      <X aria-hidden="true" /> Reject
                    </Button>
                  )}
                  {c.status !== 'approved' && (
                    <Button
                      size="sm"
                      disabled={busy === c.id}
                      onClick={() => void decide(c, 'approve')}
                      aria-label={`Approve comment by ${c.customerEmail} on ${c.productName}`}
                    >
                      <Check aria-hidden="true" /> Approve
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
