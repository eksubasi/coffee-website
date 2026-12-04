import { chromium, type FullConfig } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'

import { authFile, EMAIL, PASSWORD, tokenFile, type Role } from './helpers'

/** Logs in once per role through the real login page and stores the session for the specs. */
export default async function globalSetup(config: FullConfig) {
  const { baseURL, launchOptions } = config.projects[0].use
  mkdirSync('e2e/.auth', { recursive: true })
  const browser = await chromium.launch(launchOptions)
  for (const role of Object.keys(EMAIL) as Role[]) {
    const context = await browser.newContext({ baseURL })
    const page = await context.newPage()
    await page.goto('/login')
    await page.getByLabel('Email').fill(EMAIL[role])
    await page.getByLabel('Password').fill(PASSWORD)
    const loginResponse = page.waitForResponse((r) => r.url().includes('/api/auth/login') && r.request().method() === 'POST')
    await page.getByRole('button', { name: 'Log in' }).last().click()
    const { access } = (await (await loginResponse).json()) as { access: string }
    writeFileSync(tokenFile(role), access)
    await page.waitForURL((url) => url.pathname !== '/login')
    await context.storageState({ path: authFile(role) })
    await context.close()
  }
  await browser.close()
}
