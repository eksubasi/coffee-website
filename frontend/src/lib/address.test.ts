import { describe, expect, it } from 'vitest'

import { addressProblem } from '@/lib/address'

describe('addressProblem', () => {
  it('asks for an address when empty or blank', () => {
    expect(addressProblem('')).toBe('Enter an address.')
    expect(addressProblem('    ')).toBe('Enter an address.')
  })
  it('rejects values that are too short, have no number, or no letters', () => {
    const msg = 'Enter your full address: street, number and city.'
    expect(addressProblem('a 1')).toBe(msg)
    expect(addressProblem('Main Street Istanbul')).toBe(msg)
    expect(addressProblem('1234567890')).toBe(msg)
  })
  it('accepts a normal address', () => {
    expect(addressProblem('Istiklal Cd. 12, Istanbul')).toBeUndefined()
    expect(addressProblem('  Bagdat Caddesi 100 Kadikoy  ')).toBeUndefined()
  })
})
