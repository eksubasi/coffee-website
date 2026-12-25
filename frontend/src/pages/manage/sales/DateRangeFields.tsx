import { useId, type ReactNode } from 'react'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { daysAgo, isoDay, type DateRange } from '@/lib/manage-sales'

const PRESETS: { label: string; days: number }[] = [
  { label: '7 days', days: 6 },
  { label: '30 days', days: 29 },
  { label: '90 days', days: 89 },
  { label: '1 year', days: 364 },
]

/** From / to date inputs with quick presets. `children` sits next to them (e.g. a bucket select). */
export function DateRangeFields({
  value,
  onChange,
  children,
}: {
  value: DateRange
  onChange: (range: DateRange) => void
  children?: ReactNode
}) {
  const id = useId()
  const invalid = value.from > value.to

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-from`}>From</Label>
          <Input
            id={`${id}-from`}
            type="date"
            value={value.from}
            max={value.to}
            onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })}
            className="w-40"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-to`}>To</Label>
          <Input
            id={`${id}-to`}
            type="date"
            value={value.to}
            min={value.from}
            onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })}
            className="w-40"
          />
        </div>
        {children}
        <div className="flex flex-wrap gap-1" role="group" aria-label="Quick ranges">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => onChange({ from: daysAgo(p.days), to: isoDay(new Date()) })}
              className="h-9 rounded-md border bg-card px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      {invalid && <p className="text-xs text-destructive">“From” must be on or before “To”.</p>}
    </div>
  )
}
