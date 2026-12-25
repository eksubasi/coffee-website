import { AlertTriangle, Coffee, RotateCcw } from 'lucide-react'
import { isRouteErrorResponse, Link, useRouteError } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { usePageTitle } from '@/lib/use-page-title'

/**
 * Shown when a page crashes or a route can't load (KAN-69), instead of React Router's
 * default developer screen. It stands alone, so it works even if the layout itself failed.
 */
export function ErrorPage() {
  const error = useRouteError()
  const notFound = isRouteErrorResponse(error) && error.status === 404
  usePageTitle(notFound ? 'Page not found' : 'Something went wrong')

  if (import.meta.env.DEV) console.error(error)

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-background px-6 text-center" data-testid="error-page">
      <Link to="/" className="flex items-center gap-2 text-lg font-semibold text-primary">
        <Coffee className="size-6 text-accent" aria-hidden="true" /> Brewnook
      </Link>
      <span className="rounded-full bg-destructive/10 p-4 text-destructive">
        <AlertTriangle className="size-8" aria-hidden="true" />
      </span>
      <div className="space-y-2">
        <h1 className="type-title">{notFound ? 'Page not found' : 'Something went wrong'}</h1>
        <p className="max-w-md text-muted-foreground">
          {notFound
            ? 'The page you’re looking for doesn’t exist.'
            : 'Sorry, this page hit an unexpected error. Your cart is safe. Try again, or go back to the shop.'}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {!notFound && (
          <Button onClick={() => window.location.reload()}>
            <RotateCcw aria-hidden="true" /> Try again
          </Button>
        )}
        <Button asChild variant="outline">
          <Link to="/">Back to the shop</Link>
        </Button>
      </div>
    </main>
  )
}
