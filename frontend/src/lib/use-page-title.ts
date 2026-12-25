import { useEffect } from 'react'

export const SITE_NAME = 'Brewnook'

/** Builds a tab title: "Cart · Brewnook", or the site name alone. */
export function pageTitle(title?: string | null): string {
  return title ? `${title} · ${SITE_NAME}` : `${SITE_NAME} · Specialty coffee and brewing gear`
}

/**
 * Sets the browser tab title for the current page (KAN-69). Pass undefined while data is still
 * loading; the generic title shows until the real one is known.
 */
export function usePageTitle(title?: string | null): void {
  useEffect(() => {
    document.title = pageTitle(title)
  }, [title])
}
