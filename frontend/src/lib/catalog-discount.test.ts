import { describe, expect, it } from 'vitest'

import { normaliseProduct } from '@/lib/catalog'

const raw = { id: 3, name: 'Brazil', price: '500.00', quantity_in_stock: 5, category: { id: 1, name: 'Beans' } }

describe('discounted prices (KAN-76)', () => {
  it('uses the discounted price as the price and keeps the old one for the strike-through', () => {
    const p = normaliseProduct({ ...raw, discounted_price: '400.00', discount_rate: '0.2000' })
    expect(p.price).toBe(400)
    expect(p.originalPrice).toBe(500)
  })

  it('has no original price without a discount', () => {
    expect(normaliseProduct({ ...raw, discounted_price: '500.00', discount_rate: '0.0000' }).originalPrice).toBeUndefined()
  })

  it('still works with an API that does not send discount fields', () => {
    const p = normaliseProduct(raw)
    expect(p.price).toBe(500)
    expect(p.originalPrice).toBeUndefined()
  })
})
