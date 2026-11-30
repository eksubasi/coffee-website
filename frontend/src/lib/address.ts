/** One address rule for checkout and sign-up, so both forms say the same thing. */
export function addressProblem(value: string): string | undefined {
  const address = value.trim()
  if (!address) return 'Enter an address.'
  if (address.length < 10 || !/\p{L}/u.test(address) || !/\d/.test(address)) {
    return 'Enter your full address: street, number and city.'
  }
  return undefined
}
