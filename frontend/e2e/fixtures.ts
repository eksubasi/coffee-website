import { test as base, type BrowserContext, type Page } from '@playwright/test'

import { authFile, type Role } from './helpers'

/**
 * `as('customer')` gives a page that is already logged in as that role.
 *
 * The backend rotates the refresh cookie every time the app reloads the session, so a saved login can be
 * used by only one browser context. We therefore keep ONE context per role for the whole run and open a
 * fresh page in it for each test (cookies, and with them the session, carry over from page to page).
 */
export const test = base.extend<{ as: (role: Role) => Promise<Page> }, { sessions: Map<Role, BrowserContext> }>({
  sessions: [
    // eslint-disable-next-line no-empty-pattern -- Playwright needs the destructuring form even with no dependencies
    async ({}, provide) => {
      const sessions = new Map<Role, BrowserContext>()
      await provide(sessions)
      // Playwright may already have closed them when a test failed.
      for (const context of sessions.values()) await context.close().catch(() => {})
    },
    { scope: 'worker' },
  ],
  as: async ({ sessions, browser, baseURL }, provide) => {
    const pages: Page[] = []
    await provide(async (role) => {
      let context = sessions.get(role)
      if (!context) {
        context = await browser.newContext({ baseURL, storageState: authFile(role) })
        sessions.set(role, context)
      }
      const page = await context.newPage()
      pages.push(page)
      return page
    })
    // Let in-flight requests finish first: closing a page mid-way through a session refresh would lose the
    // new refresh cookie and log that role out for the rest of the run.
    for (const page of pages) {
      await page.waitForLoadState('networkidle').catch(() => {})
    }
    // After a failed test Playwright starts a new worker. Save the newest cookies for it, so that one
    // failure does not log every role out and fail the rest of the run too.
    for (const [role, context] of sessions) await context.storageState({ path: authFile(role) }).catch(() => {})
    for (const page of pages) {
      await page.close()
    }
  },
})

export { expect } from '@playwright/test'
