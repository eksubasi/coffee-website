import { useEffect, useRef, useState } from 'react'

import { connectToSupportQueue } from '@/lib/support-chat'

/**
 * Keeps a live connection to the support queue (KAN-86 socket). `onChange` runs when the socket
 * opens and whenever the queue changes: a new chat, a claim, a release, a close, or a guest who
 * logs in mid-chat (KAN-88). Reconnects after 3 s if the connection drops.
 * Returns whether the live connection is currently open.
 */
export function useSupportQueue(onChange: () => void): boolean {
  const [live, setLive] = useState(false)
  const latest = useRef(onChange)

  useEffect(() => {
    latest.current = onChange
  })

  useEffect(() => {
    const controller = new AbortController()
    let socket: WebSocket | undefined
    let retry: number | undefined

    function reconnect() {
      setLive(false)
      if (!controller.signal.aborted) retry = window.setTimeout(() => void connect(), 3000)
    }

    async function connect() {
      try {
        const connection = await connectToSupportQueue(controller.signal)
        if (controller.signal.aborted) {
          connection.close()
          return
        }
        socket = connection
        connection.onopen = () => {
          setLive(true)
          latest.current()
        }
        connection.onmessage = () => latest.current()
        connection.onclose = reconnect
      } catch {
        reconnect()
      }
    }

    void connect()
    return () => {
      controller.abort()
      window.clearTimeout(retry)
      socket?.close()
    }
  }, [])

  return live
}

/** "just now", "4 min", "2 h", "3 d" — how long ago an ISO time was. */
export function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000)
  if (!Number.isFinite(minutes) || minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h`
  return `${Math.floor(minutes / (60 * 24))} d`
}
