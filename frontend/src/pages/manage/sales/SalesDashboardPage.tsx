import { BarChart3, FileText, Percent, Tag } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="type-title">Sales</h1>
        <p className="type-caption">Prices, discounts, invoices and revenue in one place.</p>
      </div>

      <Tabs value={tab.value} onValueChange={(value) => setParams({ tab: value }, { replace: true })} className="space-y-6">
        <TabsList aria-label="Sales sections" className="flex gap-1 overflow-x-auto border-b">
          {TABS.map((t) => (
            <TabsTrigger
              key={t.value}
              value={t.value}
              className="-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 border-transparent px-4 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-primary"
            >
              <t.icon className="size-4" aria-hidden="true" />
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* Only the open tab is mounted, so its data is reloaded when you come back to it. */}
        {TABS.map((t) => (
          <TabsContent key={t.value} value={t.value}>
            <t.panel />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  )
}
