import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  api,
  ApiError,
  describeError,
  errorMessage,
  NETWORK_ERROR_MESSAGE,
  normalizeErrorBody,
  SERVER_ERROR_MESSAGE,
  setAccessToken,
} from '@/lib/api'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => {
  vi.unstubAllGlobals()
  setAccessToken(null)
})

describe('describeError', () => {
  it('uses the detail message', () => {
    expect(describeError({ detail: 'Nope' }, 'fallback')).toBe('Nope')
  })

  it('joins field errors', () => {
    expect(describeError({ email: ['Already used.'] }, 'fallback')).toBe('email: Already used.')
  })

  it('falls back when the body is unusable', () => {
    expect(describeError(undefined, 'fallback')).toBe('fallback')
  })
})

describe('api()', () => {
  it('sends the access token as a Bearer header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    setAccessToken('abc')
    await api('/api/cart')
    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer abc')
  })

  it('refreshes the token once and retries after a 401', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(401, { detail: 'expired' }))
      .mockResolvedValueOnce(json(200, { access: 'new-token' }))
      .mockResolvedValueOnce(json(200, { items: [] }))
    vi.stubGlobal('fetch', fetchMock)
    setAccessToken('old')
    expect(await api('/api/cart')).toEqual({ items: [] })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(String(fetchMock.mock.calls[1][0])).toContain('/api/auth/refresh')
  })

  it('throws an ApiError with the status for failed requests', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(404, { detail: 'Not found.' })))
    await expect(api('/api/products/999/')).rejects.toMatchObject({ status: 404, message: 'Not found.' })
  })

  it('reports an unreachable server as status 0', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')))
    const error = await api('/api/health').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(0)
  })
})

describe('KAN-102 error format', () => {
  const envelope = (code: string, message: string, details: Record<string, unknown> | null = null) => ({
    error: { code, message, details, request_id: 'req-1' },
  })

  it('describeError reads the new message', () => {
    expect(describeError(envelope('conflict', 'Already taken.'), 'fallback')).toBe('Already taken.')
  })

  it('describeError lists every field of a validation error', () => {
    const body = envelope('validation_error', 'Enter a valid email.', { email: ['Enter a valid email.'], password: ['Too short.'] })
    expect(describeError(body, 'fallback')).toBe('email: Enter a valid email. password: Too short.')
  })

  it('normalizeErrorBody keeps the old shape for pages that read e.data', () => {
    expect(normalizeErrorBody(envelope('conflict', 'Not enough stock.', { problems: [1] }))).toEqual({
      detail: 'Not enough stock.',
      problems: [1],
    })
    expect(normalizeErrorBody({ detail: 'old' })).toEqual({ detail: 'old' })
  })

  it('ApiError carries the code, request id and legacy data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(409, envelope('conflict', 'Not enough stock.', { problems: [2] }))))
    const error = await api('/api/checkout').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('conflict')
    expect((error as ApiError).requestId).toBe('req-1')
    expect((error as ApiError).message).toBe('Not enough stock.')
    expect((error as ApiError).data).toEqual({ detail: 'Not enough stock.', problems: [2] })
  })

  it('500 errors get a friendly message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(500, envelope('server_error', 'internal'))))
    const error = (await api('/api/x').catch((e: unknown) => e)) as ApiError
    expect(error.status).toBe(500)
    expect(error.message).toBe(SERVER_ERROR_MESSAGE)
  })

  it('500 without a JSON body still gets the friendly message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 })))
    const error = (await api('/api/x').catch((e: unknown) => e)) as ApiError
    expect(error.message).toBe(SERVER_ERROR_MESSAGE)
  })

  it('network errors get a friendly message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const error = (await api('/api/x').catch((e: unknown) => e)) as ApiError
    expect(error.status).toBe(0)
    expect(error.message).toBe(NETWORK_ERROR_MESSAGE)
    expect(errorMessage(error, 'fallback')).toBe(NETWORK_ERROR_MESSAGE)
  })

  it('errorMessage falls back for unknown errors', () => {
    expect(errorMessage(new Error('x'), 'fallback')).toBe('fallback')
  })
})
