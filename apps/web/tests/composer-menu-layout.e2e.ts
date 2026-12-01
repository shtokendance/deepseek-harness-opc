import { chromium, type Locator } from 'playwright'
import { afterAll, beforeAll, expect, it, onTestFailed, onTestFinished } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspaceZh, saveFailureShot, writeComposerDraft, ZH_BROWSER_LOCALE } from './support.ts'

let scaffold: Awaited<ReturnType<typeof launchWebScaffold>>
let browser: Awaited<ReturnType<typeof chromium.launch>>

beforeAll(async () => {
  scaffold = await launchWebScaffold()
  browser = await chromium.launch()
})

afterAll(async () => {
  try { await browser?.close() }
  finally { await scaffold?.close() }
})

it.each([
  { platform: 'win32', deviceScaleFactor: 1.25, positionedCard: false },
  { platform: 'darwin', deviceScaleFactor: 2, positionedCard: false },
  { platform: 'win32', deviceScaleFactor: 1.25, positionedCard: true },
  { platform: 'darwin', deviceScaleFactor: 2, positionedCard: true },
])('keeps composer menus above the workspace controls on $platform with positionedCard=$positionedCard', async ({ platform, deviceScaleFactor, positionedCard }) => {
  const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1200, height: 800 }, deviceScaleFactor })
  onTestFinished(() => page.close())
  onTestFailed(() => saveFailureShot(page, `composer-menu-layout-${platform}`))
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  await page.evaluate((value) => {
    document.documentElement.setAttribute('data-platform', value)
    if (value === 'win32') {
      document.documentElement.setAttribute('data-windows-titlebar', '')
      document.documentElement.style.setProperty('--dsh-windows-titlebar-height', '40px')
    }
  }, platform)

  if (positionedCard) {
    await page.addStyleTag({ content: 'html [data-composer-card] { position: relative; isolation: isolate }' })
  }

  const composer = page.locator('[data-composer-card]')
  const input = composer.locator('[data-composer-input]')
  const workspaceRow = page.getByRole('button', { name: '选择工作区', exact: true }).locator('..')
  const suggestions = page.locator('[data-trigger-menu]')
  const picker = page.locator('[aria-label="/permission 选项"]')
  const headline = page.locator('[data-conversation-hero-heading]')

  const gapAboveWorkspace = async (menu: Locator) => {
    const workspaceBox = await workspaceRow.boundingBox()
    const menuBox = await menu.boundingBox()
    if (workspaceBox === null || menuBox === null) return undefined
    return workspaceBox.y - menuBox.y - menuBox.height
  }

  for (const viewport of [{ width: 1200, height: 800 }, { width: 780, height: 580 }]) {
    await page.setViewportSize(viewport)
    expect(await headline.isVisible()).toBe(true)
    await writeComposerDraft(page, input, '/')
    await suggestions.getByRole('option').first().waitFor()
    await expect.poll(() => gapAboveWorkspace(suggestions)).toBeCloseTo(4, 0)
    const menuBox = (await suggestions.boundingBox())!
    const cardBox = (await composer.boundingBox())!
    expect(menuBox.x).toBeCloseTo(cardBox.x)
    expect(menuBox.width).toBeCloseTo(cardBox.width)
    expect(menuBox.y).toBeGreaterThanOrEqual(83)
    expect(await headline.isVisible()).toBe(false)

    await writeComposerDraft(page, input, '/permission')
    await input.press('Escape')
    await input.press('Enter')
    await picker.getByRole('option').first().waitFor({ timeout: 10_000 })
    await expect.poll(() => gapAboveWorkspace(picker)).toBeCloseTo(4, 0)
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'hidden' })
    expect(await headline.isVisible()).toBe(true)
    await writeComposerDraft(page, input, '')
  }
})
