import { BarChart3, FileText, Percent, Tag } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'

import { cn } from '@/lib/utils'

import { DiscountsPanel } from './DiscountsPanel'
import { InvoicesPanel } from './InvoicesPanel'
import { PricesPanel } from './PricesPanel'
import { RevenuePanel } from './RevenuePanel'

const TABS = [
  { value: 'prices', label: 'Prices', icon: Tag, panel: PricesPanel },
  { value: 'discounts', label: 'Discounts', icon: Percent, panel: DiscountsPanel },
  { value: 'invoices', label: 'Invoices', icon: FileText, panel: InvoicesPanel },
  { value: 'revenue', label: 'Revenue & profit', icon: BarChart3, panel: RevenuePanel },
] as const

type TabValue = (typeof TABS)[number]['value']

/**
 * /manage/sales — the sales manager's dashboard (KAN-80, Req 11): prices, discount campaigns,
 * invoices by date and the revenue/profit chart on one screen. The open tab is in the URL
 * (?tab=revenue), so it survives a reload and can be linked from the sidebar.
 */
export function SalesDashboardPage({ defaultTab = 'prices' }: { defaultTab?: TabValue }) {
  const [params, setParams] = useSearchParams()
  const tab = TABS.find((t) => t.value === params.get('tab')) ?? TABS.find((t) => t.value === defaultTab) ?? TABS[0]
  const Panel = tab.panel

  return (
    <div className="space-y-6">
      <div>
        <h1 className="type-title">Sales</h1>
        <p className="type-caption">Prices, discounts, invoices and revenue in one place.</p>
      </div>

      <div role="tablist" aria-label="Sales sections" className="flex gap-1 overflow-x-auto border-b">
        {TABS.map((t) => {
          const selected = t.value === tab.value
          return (
            <button
              key={t.value}
              type="button"
              role="tab"
              id={`sales-tab-${t.value}`}
              aria-selected={selected}
              aria-controls="sales-panel"
              onClick={() => setParams({ tab: t.value }, { replace: true })}
              className={cn(
                '-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
                selected ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              <t.icon className="size-4" aria-hidden="true" />
              {t.label}
            </button>
          )
        })}
      </div>

      <div role="tabpanel" id="sales-panel" aria-labelledby={`sales-tab-${tab.value}`}>
        {/* key: each tab starts fresh, so its data is reloaded when you come back to it */}
        <Panel key={tab.value} />
      </div>
    </div>
  )
}
