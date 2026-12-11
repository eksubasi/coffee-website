import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { PriceTag } from '@/components/common/PriceTag'

describe('PriceTag discount display', () => {
  it('shows the old price struck through and the percentage off', () => {
    render(<PriceTag price={400} originalPrice={500} />)
    const tag = screen.getByTestId('price-tag')
    expect(tag.querySelector('s')).toHaveTextContent('500')
    expect(tag).toHaveTextContent('−20%')
  })

  it('tells screen readers which price is the new one', () => {
    render(<PriceTag price={400} originalPrice={500} />)
    expect(screen.getByTestId('price-tag')).toHaveTextContent(/Now .*400/)
    expect(screen.getByTestId('price-tag')).toHaveTextContent(/was .*500/)
  })

  it('shows a plain price when there is no discount', () => {
    render(<PriceTag price={500} />)
    expect(screen.getByTestId('price-tag').querySelector('s')).toBeNull()
    expect(screen.getByTestId('price-tag')).not.toHaveTextContent('%')
  })

  it('ignores an "original" price that is not higher', () => {
    render(<PriceTag price={500} originalPrice={500} />)
    expect(screen.getByTestId('price-tag').querySelector('s')).toBeNull()
  })
})
