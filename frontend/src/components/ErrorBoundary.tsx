import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'

import { Button } from '@/components/ui/button'

interface Props {
  children: ReactNode
  /** Replaces the default fallback (used by tests). */
  fallback?: ReactNode
}

interface State {
  error: Error | null
}

/**
 * Last line of defence (KAN-102): catches render errors anywhere in the app, including
 * providers outside the router, and shows a friendly page with a reload button instead of
 * a blank screen. Route-level crashes are still handled by ErrorPage (KAN-69).
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (import.meta.env.DEV) console.error(error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    if (this.props.fallback !== undefined) return this.props.fallback

    return (
      <main
        role="alert"
        className="flex min-h-screen flex-col items-center justify-center gap-5 bg-background px-6 text-center"
        data-testid="error-boundary"
      >
        <span className="rounded-full bg-destructive/10 p-4 text-destructive">
          <AlertTriangle className="size-8" aria-hidden="true" />
        </span>
        <div className="space-y-2">
          <h1 className="type-title">Something went wrong</h1>
          <p className="max-w-md text-muted-foreground">
            Sorry, Brewnook hit an unexpected error. Your cart is safe. Reloading the page usually fixes it.
          </p>
        </div>
        <Button onClick={() => window.location.reload()}>
          <RotateCcw aria-hidden="true" /> Reload
        </Button>
      </main>
    )
  }
}
