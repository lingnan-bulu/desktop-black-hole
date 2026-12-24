// End-to-end smoke flow driving the real Electron app with playwright-core.
// Uses a workspace-local temp dir because macOS protected-path rules keep os.tmpdir() out of the Vault.
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import electronPath from 'electron'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const tmpRoot = path.join(root, '.e2e-tmp')
fs.rmSync(tmpRoot, { recursive: true, force: true })
const runDir = path.join(tmpRoot, `run-${Date.now()}`)
const userDataDir = path.join(runDir, 'userData')
const sourceDir = path.join(runDir, 'sources')
fs.mkdirSync(userDataDir, { recursive: true })
fs.mkdirSync(sourceDir, { recursive: true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let stepIndex = 0
function step(name) {
  stepIndex += 1
  console.log(`\n[${String(stepIndex).padStart(2, '0')}] ${name}`)
}
function pass(msg = 'ok') {
  console.log(`     ✓ ${msg}`)
}

async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await predicate()
    if (last) return last
    await sleep(100)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

let app
let failed = false
const logs = []

try {
  step('Launch Electron with isolated userData and locate both windows')
  app = await electron.launch({
    executablePath: electronPath,
    args: ['.'],
    cwd: root,
    env: {
      ...process.env,
      BLACKHOLE_USER_DATA: userDataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    },
    timeout: 40000
  })
  app.process().stderr?.on('data', (chunk) => logs.push(`[stderr] ${chunk.toString().trim()}`))
  app.process().stdout?.on('data', (chunk) => logs.push(`[stdout] ${chunk.toString().trim()}`))

  const { overlay, rope } = await waitFor(
    async () => {
      const wins = app.windows()
      const overlayWin = wins.find((w) => w.url().includes('view=overlay'))
      const ropeWin = wins.find((w) => w.url().includes('view=rope'))
      return overlayWin && ropeWin ? { overlay: overlayWin, rope: ropeWin } : null
    },
    25000,
    'rope and overlay windows'
  )
  overlay.on('pageerror', (err) => logs.push(`[overlay pageerror] ${err.message}`))
  overlay.on('console', (msg) => {
    if (msg.type() === 'error') logs.push(`[overlay console.error] ${msg.text()}`)
  })
  rope.on('pageerror', (err) => logs.push(`[rope pageerror] ${err.message}`))

  await overlay.waitForFunction(() => !!window.blackHole && !!document.querySelector('[data-testid="overlay-root"]'))
  await rope.waitForFunction(() => !!window.blackHole)
  const initial = await overlay.evaluate(() => window.blackHole.getOverlayState())
  assert.equal(initial.visible, false, 'overlay starts hidden')
  pass(`windows ready, overlay hidden (showCount=${initial.showCount})`)

  step('Summon overlay from the rope window')
  await rope.evaluate(() => window.blackHole.triggerSummon())
  await overlay.waitForFunction(
    () => document.querySelector('[data-testid="overlay-root"]')?.getAttribute('data-visible') === 'true'
  )
  const visibleState = await overlay.evaluate(() => window.blackHole.getOverlayState())
  assert.equal(visibleState.visible, true, 'overlay visible after summon')
  const ropeAfterSummon = await rope.evaluate(() => window.blackHole.getRopeState())
  assert.equal(ropeAfterSummon.visible, false, 'rope hides after summon')
  const panelSize = await overlay.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }))
  assert.ok(panelSize.w <= 1200 && panelSize.h <= 800, `expected floating panel, got ${panelSize.w}x${panelSize.h}`)
  await overlay.mouse.move(panelSize.w / 2, 72)
  const overlayBounds = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=overlay'))
    return win ? win.getBounds() : null
  })
  assert.ok(overlayBounds, 'overlay window exists')
  assert.ok(
    overlayBounds.width <= 1200 && overlayBounds.height <= 800,
    `overlay should not cover the desktop, got ${overlayBounds.width}x${overlayBounds.height}`
  )
  pass(`overlay shown as floating panel ${overlayBounds.width}×${overlayBounds.height}, rope hidden`)

  step('Ingest a real file through IPC and verify Vault transaction + orbit card')
  const reportName = '2026 预算报告.txt'
  const reportPath = path.join(sourceDir, reportName)
  fs.writeFileSync(reportPath, 'e2e budget content')
  const results = await overlay.evaluate((p) => window.blackHole.ingestPaths([p]), reportPath)
  assert.equal(results.length, 1)
  assert.equal(results[0].ok, true, `ingest failed: ${JSON.stringify(results[0].error)}`)
  const item = results[0].item
  assert.equal(item.categoryId, 'documents')
  assert.equal(item.displayName, reportName)
  assert.ok(item.tags.includes('预算'), 'keyword tag 预算 attached')
  assert.equal(fs.existsSync(reportPath), false, 'source file was moved')
  assert.ok(item.vaultPath.startsWith(path.join(userDataDir, 'Vault') + path.sep), 'stored inside default Vault')
  assert.equal(fs.readFileSync(item.vaultPath, 'utf8'), 'e2e budget content')

  const card = await overlay.waitForSelector(`[data-testid="file-card"][data-item-name="${reportName}"]`, {
    timeout: 15000
  })
  assert.ok(await card.isVisible(), 'file card visible on orbit')
  const ls = await overlay.evaluate(() => window.blackHole.listItems())
  assert.equal(ls.length, 1)
  pass(`moved to ${path.relative(runDir, item.vaultPath)}, card rendered`)

  step('Search filters cards and empty state appears')
  await overlay.fill('[data-testid="search-input"]', '预算')
  await overlay.waitForFunction(() => document.querySelectorAll('[data-testid="file-card"]').length === 1)
  await overlay.fill('[data-testid="search-input"]', '绝对不存在的关键词')
  await overlay.waitForSelector('[data-testid="empty-hint"]', { state: 'visible', timeout: 8000 })
  await overlay.fill('[data-testid="search-input"]', '')
  await overlay.waitForFunction(() => document.querySelectorAll('[data-testid="file-card"]').length === 1)
  pass('search match, empty state, and clear all work')

  step('Bottom dock category entry expands in place and returns to overview')
  const entry = await overlay.waitForSelector('[data-testid="category-entry"][data-category="documents"]')
  assert.ok(await entry.isVisible(), 'documents dock entry rendered')
  await entry.click()
  await overlay.waitForSelector('[data-testid="back-overview"]', { state: 'visible' })
  assert.equal(await overlay.locator('[data-testid="file-card"]').count(), 1)
  await overlay.click('[data-testid="back-overview"]')
  await overlay.waitForSelector('[data-testid="category-entry"][data-category="documents"]', { state: 'visible' })
  await overlay.click('[data-testid="more-categories"]')
  await overlay.waitForSelector('[data-testid="more-categories-menu"]', { state: 'visible' })
  assert.equal(await overlay.locator('[data-testid="more-category-entry"]').count(), 8, 'more menu lists all categories')
  await overlay.click('[data-testid="more-category-entry"][data-category="audio"]')
  await overlay.waitForSelector('[data-testid="back-overview"]', { state: 'visible' })
  await overlay.click('[data-testid="back-overview"]')
  pass('dock category click, more menu (8 categories), and back to overview')

  step('Settings panel opens and closes')
  await overlay.click('[data-testid="open-settings"]')
  await overlay.waitForSelector('[data-testid="settings-panel"]', { state: 'visible' })
  const shortcutText = (await overlay.locator('[data-testid="shortcut-display"]').innerText()).trim()
  assert.ok(shortcutText.length > 0, 'shortcut displayed')
  await overlay.click('[data-testid="settings-panel"] button[aria-label="关闭设置"]')
  await overlay.waitForSelector('[data-testid="settings-panel"]', { state: 'detached' })
  pass(`shortcut registered/displayed: ${shortcutText}`)

  step('Restore conflict asks the user, then restores as a renamed copy')
  await overlay.click(`[data-testid="file-card"][data-item-name="${reportName}"]`)
  await overlay.waitForSelector('[data-testid="detail-panel"]', { state: 'visible' })
  const detailText = await overlay.locator('[data-testid="detail-panel"]').innerText()
  assert.ok(detailText.includes(reportName), 'detail panel shows item')
  fs.writeFileSync(reportPath, 'newer file at original location')
  await overlay.click('[data-testid="detail-restore"]')
  await overlay.waitForSelector('[data-testid="restore-conflict"]', { state: 'visible', timeout: 8000 })
  await overlay.click('[data-testid="conflict-restore-copy"]')
  const copyPath = path.join(sourceDir, '2026 预算报告 (恢复).txt')
  await waitFor(
    () => fs.existsSync(copyPath) && !fs.existsSync(item.vaultPath),
    12000,
    'restored copy to appear'
  )
  assert.equal(fs.readFileSync(copyPath, 'utf8'), 'e2e budget content')
  assert.equal(fs.readFileSync(reportPath, 'utf8'), 'newer file at original location')
  await overlay.waitForFunction(() => document.querySelectorAll('[data-testid="file-card"]').length === 0, null, {
    timeout: 10000
  })
  await overlay.waitForSelector('[data-testid="detail-panel"]', { state: 'detached', timeout: 8000 })
  pass('conflict dialog shown, copy restored, original preserved, card removed')

  step('Collapse overlay via close button')
  await overlay.click('[data-testid="overlay-close"]')
  await overlay.waitForFunction(
    () => document.querySelector('[data-testid="overlay-root"]')?.getAttribute('data-visible') === 'false'
  )
  await waitFor(async () => !(await overlay.evaluate(() => window.blackHole.getOverlayState())).visible, 8000, 'overlay hidden')
  pass('overlay collapsed')

  step('Re-summon resets state; empty overview is shown')
  await rope.evaluate(() => window.blackHole.triggerSummon())
  await overlay.waitForFunction(
    () => document.querySelector('[data-testid="overlay-root"]')?.getAttribute('data-visible') === 'true'
  )
  await overlay.waitForSelector('[data-testid="empty-hint"]', { state: 'visible', timeout: 8000 })
  pass('state reset on re-show')

  step('Ingest a second item, then a failing ingest surfaces an error toast')
  const photoPath = path.join(sourceDir, 'vacation.png')
  fs.writeFileSync(photoPath, 'fake png bytes')
  const photoResults = await overlay.evaluate((p) => window.blackHole.ingestPaths([p]), photoPath)
  assert.equal(photoResults[0].ok, true)
  assert.equal(photoResults[0].item.categoryId, 'images')
  assert.equal(photoResults[0].item.displayName, 'vacation.png')
  await overlay.waitForSelector('[data-testid="file-card"][data-item-name="vacation.png"]', { timeout: 10000 })
  await overlay.waitForSelector('[data-testid="category-entry"][data-category="images"]', { timeout: 8000 })
  const photoCard = overlay.locator('[data-testid="file-card"][data-item-name="vacation.png"]')
  assert.equal(
    await photoCard.locator('.type-icon').getAttribute('data-category'),
    'images',
    'image file uses the image type icon'
  )

  const missingPath = path.join(sourceDir, 'does-not-exist.txt')
  const failResults = await overlay.evaluate((p) => window.blackHole.ingestPaths([p]), missingPath)
  assert.equal(failResults[0].ok, false)
  assert.equal(failResults[0].error.code, 'NOT_FOUND')
  const errorToast = await overlay.waitForSelector('.toast.toast-error', { state: 'visible', timeout: 8000 })
  const toastText = await errorToast.innerText()
  assert.ok(toastText.includes('找不到'), `error toast text: ${toastText}`)
  const ls2 = await overlay.evaluate(() => window.blackHole.listItems())
  assert.equal(ls2.length, 1, 'failed ingest created no item')
  pass('second item archived; failure shows toast and leaves vault intact')

  step('Cards ride elliptical orbits, pause on hover, and brighten the hole when pointer approaches')
  const orbitInfo = await overlay.locator('[data-testid="file-card"]').first().evaluate((el) => {
    const cs = getComputedStyle(el)
    return { path: cs.offsetPath, play: cs.animationPlayState, anchor: cs.offsetAnchor }
  })
  assert.ok(orbitInfo.path.includes('ellipse'), `card offset-path should be an ellipse, got ${orbitInfo.path}`)
  assert.equal(orbitInfo.play, 'paused', 'orbit pauses while pointer is over the overlay')
  await overlay.mouse.move(panelSize.w / 2, panelSize.h * 0.45)
  await overlay.waitForSelector('.overlay-root.near-hole', { timeout: 4000 })
  await overlay.mouse.move(panelSize.w / 2, 72)
  await overlay.waitForFunction(() => !document.querySelector('.overlay-root')?.classList.contains('near-hole'))
  pass(`offset-path=${orbitInfo.path}, hover pause + near-hole glow working`)

  step('Compact drop bar shrinks the window off the desktop, then restores the panel')
  assert.ok(await overlay.locator('[data-testid="pick-files"]').isVisible(), 'pick files button visible')
  const getOverlayBounds = async () =>
    app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=overlay'))
      return win ? win.getBounds() : null
    })
  await overlay.click('[data-testid="compact-toggle"]')
  await overlay.waitForFunction(
    () => document.querySelector('[data-testid="overlay-root"]')?.getAttribute('data-compact') === 'true'
  )
  await overlay.waitForSelector('[data-testid="compact-bar"]', { state: 'visible' })
  const compactBounds = await waitFor(
    async () => {
      const b = await getOverlayBounds()
      return b && b.height <= 100 ? b : null
    },
    8000,
    'compact window bounds'
  )
  assert.ok(compactBounds.width <= 500, `compact bar should be small, got ${compactBounds.width}x${compactBounds.height}`)
  await overlay.click('[data-testid="compact-expand"]')
  await overlay.waitForFunction(
    () => document.querySelector('[data-testid="overlay-root"]')?.getAttribute('data-compact') !== 'true'
  )
  const expandedBounds = await waitFor(
    async () => {
      const b = await getOverlayBounds()
      return b && b.width >= 1000 && b.height >= 700 ? b : null
    },
    8000,
    'expanded window bounds'
  )
  await overlay.waitForSelector('[data-testid="file-card"][data-item-name="vacation.png"]', { timeout: 8000 })
  pass(`compact ${compactBounds.width}×${compactBounds.height} → expanded ${expandedBounds.width}×${expandedBounds.height}`)

  step('Quit the app cleanly')
  await app.close()
  app = null
  pass('electron exited')

  console.log('\nE2E PASSED')
  fs.rmSync(tmpRoot, { recursive: true, force: true })
} catch (err) {
  failed = true
  console.error('\nE2E FAILED:', err?.stack ?? err)
  if (logs.length > 0) {
    console.error('\n--- app logs ---\n' + logs.slice(-60).join('\n'))
  }
  try {
    if (app) {
      const wins = app.windows()
      const overlay = wins.find((w) => w.url().includes('view=overlay'))
      if (overlay) {
        await overlay.screenshot({ path: path.join(tmpRoot, 'failure-overlay.png') }).catch(() => undefined)
      }
    }
  } catch {
    // ignore screenshot errors
  }
  try {
    if (app) await app.close()
  } catch {
    // ignore close errors
  }
} finally {
  process.exit(failed ? 1 : 0)
}
