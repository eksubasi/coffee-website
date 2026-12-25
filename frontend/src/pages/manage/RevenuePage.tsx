import { RevenuePanel } from '@/pages/manage/sales/RevenuePanel'

/**
 * /manage/revenue — revenue and profit/loss between two dates (KAN-129, Req 11; backend KAN-79).
 * Sales manager only: the route guard comes from MANAGE_SECTIONS. The same panel is also a tab
 * of the sales dashboard; this page shows it on its own, without the other tabs.
 */
export function RevenuePage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="type-title">Revenue &amp; profit</h1>
        <p className="type-caption">
          Revenue, cost, profit and refunds between two dates. Products without a cost count 50% of their sale price.
        </p>
      </div>
      <RevenuePanel />
    </div>
  )
}
