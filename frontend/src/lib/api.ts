/**
 * Thin fetch wrapper. The base URL comes from VITE_API_BASE_URL (default: "" = same origin,
 * which the Vite dev server proxies to the Django backend).
 *
 * Auth: the short-lived access token is kept in memory only (never in localStorage); the refresh token
 * is an httpOnly cookie managed by the backend, so requests are sent with credentials.
 */
const BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')

/** The backend's error body (KAN-102): {"error": {code, message, details, request_id}}. */
export interface ApiErrorBody {
  code: string
  message: string
  details: Record<string, unknown> | null
  request_id: string | null
}

export const NETWORK_ERROR_MESSAGE = 'We couldn’t reach the server. Check your connection and try again.'
export const SERVER_ERROR_MESSAGE = 'Something went wrong on our side. Please try again in a moment.'

export class ApiError extends Error {
  status: number
  /**
   * Parsed JSON error body in the older DRF shape ({"detail": "..."} or {"field": ["msg"]}),
   * so pages that read field errors or extra keys (e.g. checkout "problems") keep working.
   * New-format bodies are converted by normalizeErrorBody().
   */
  data?: unknown
  /** snake_case error code from the backend, e.g. "validation_error" (undefined for old bodies). */
  code?: string
  /** Request id to quote when reporting a problem. */
  requestId?: string

  constructor(message: string, status: number, data?: unknown, code?: string, requestId?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.data = data
    this.code = code
    this.requestId = requestId
  }
}

/** The error object of a new-format body, or undefined for anything else. */
export function errorEnvelope(data: unknown): ApiErrorBody | undefined {
  if (!data || typeof data !== 'object') return undefined
  const error = (data as { error?: unknown }).error
  if (!error || typeof error !== 'object') return undefined
  const body = error as Partial<ApiErrorBody>
  if (typeof body.code !== 'string' || typeof body.message !== 'string') return undefined
  return {
    code: body.code,
    message: body.message,
    details: body.details && typeof body.details === 'object' ? body.details : null,
    request_id: typeof body.request_id === 'string' ? body.request_id : null,
  }
}

/**
 * Converts a new-format error body into the older DRF shape: the details (field errors,
 * "problems", ...) become top-level keys and the message becomes "detail". For validation
 * errors with field details the message is left out, so describeError() still lists every
 * field. Old-format bodies are returned unchanged.
 */
export function normalizeErrorBody(data: unknown): unknown {
  const envelope = errorEnvelope(data)
  if (!envelope) return data
  const legacy: Record<string, unknown> = { ...(envelope.details ?? {}) }
  if (envelope.code !== 'validation_error' || !envelope.details) legacy.detail = envelope.message
  return legacy
}

let accessToken: string | null = null
let refreshing: Promise<string | null> | null = null

export function setAccessToken(token: string | null) {
  accessToken = token
}

/**
 * Turns an error body into one readable string. Accepts the new format
 * ({"error": {"message", "details"}}) and the older DRF shapes ({"detail": "..."} or
 * {"field": ["msg"]}).
 */
export function describeError(data: unknown, fallback: string): string {
  const body = normalizeErrorBody(data)
  if (body && typeof body === 'object') {
    const fields = body as Record<string, unknown>
    if (typeof fields.detail === 'string') return fields.detail
    const parts = Object.entries(fields).flatMap(([field, value]) => {
      const messages = Array.isArray(value) ? value : [value]
      return messages.filter((m): m is string => typeof m === 'string').map((m) => (field === 'non_field_errors' ? m : `${field}: ${m}`))
    })
    if (parts.length > 0) return parts.join(' ')
  }
  return fallback
}

/** A message for the user for any thrown error: friendly text for network and server errors. */
export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return NETWORK_ERROR_MESSAGE
    if (error.status >= 500) return SERVER_ERROR_MESSAGE
    return error.message || fallback
  }
  return fallback
}

/** Asks the backend for a new access token using the refresh cookie. One call at a time. */
export function refreshAccessToken(): Promise<string | null> {
  refreshing ??= fetch(`${BASE_URL}/api/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then(async (response) => {
      if (!response.ok) return null
      const data = (await response.json()) as { access?: string }
      accessToken = data.access ?? null
      return accessToken
    })
    .catch(() => null)
    .finally(() => {
      refreshing = null
    })
  return refreshing
}

async function send(path: string, init: RequestInit | undefined, json: unknown): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (json !== undefined) headers['Content-Type'] = 'application/json'
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  try {
    return await fetch(`${BASE_URL}${path}`, {
      ...init,
      credentials: 'include',
      headers: { ...headers, ...init?.headers },
      body: json !== undefined ? JSON.stringify(json) : init?.body,
    })
  } catch {
    throw new ApiError(NETWORK_ERROR_MESSAGE, 0)
  }
}

async function request(
  path: string,
  init?: RequestInit & { json?: unknown },
): Promise<Response> {
  const { json, ...rest } = init ?? {}
  let response = await send(path, rest, json)

  if (response.status === 401 && accessToken && !path.startsWith('/api/auth/')) {
    if (await refreshAccessToken()) {
      response = await send(path, rest, json)
    }
  }

  if (!response.ok) {
    const raw = await response.json().catch(() => undefined)
    const envelope = errorEnvelope(raw)
    // Never show a raw 5xx message (or a proxy's HTML page) to the user.
    const message =
      response.status >= 500 ? SERVER_ERROR_MESSAGE : describeError(raw, `Request failed (${response.status})`)
    throw new ApiError(
      message,
      response.status,
      normalizeErrorBody(raw),
      envelope?.code,
      envelope?.request_id ?? response.headers.get('X-Request-ID') ?? undefined,
    )
  }

  return response
}

export async function api<T>(
  path: string,
  init?: RequestInit & { json?: unknown },
): Promise<T> {
  const response = await request(path, init)
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export async function apiBlob(path: string): Promise<Blob> {
  const response = await request(path, {
    headers: { Accept: '*/*' },
  })

  const contentType = response.headers
    .get('Content-Type')
    ?.split(';')[0]
    .trim()
    .toLowerCase()

  if (contentType !== 'application/pdf') {
    throw new ApiError(
      'The server did not return an invoice PDF.',
      response.status,
    )
  }

  return response.blob()
}

export async function apiAttachmentBlob(path: string): Promise<Blob> {
  const response = await request(path, {
    headers: { Accept: '*/*' },
  })
  return response.blob()
}
