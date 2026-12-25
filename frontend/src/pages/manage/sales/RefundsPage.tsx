import { RefundsPanel } from './RefundsPanel'

/** /manage/refunds — the sales manager's return and refund queue (Req 16). */
export function RefundsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="type-title">Returns &amp; refunds</h1>
        <p className="type-caption">
          Customers can return delivered products within 30 days. Approve once the product is back in the store.
        </p>
      </div>
      <RefundsPanel />
    </div>
  )
}
