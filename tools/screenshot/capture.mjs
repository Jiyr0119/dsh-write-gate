/**
 * Capture the README screenshots from the real plugin components.
 *
 * Usage: `pnpm screenshots` (needs `pnpm build` first — the harness loads `lib/client.js`)
 *
 * - starts the tiny static server from `serve.mjs` (repo root),
 * - drives the harness in the locally installed Google Chrome via Playwright
 *   (`channel: 'chrome'` — nothing is downloaded),
 * - waits for the harness readiness flag, then exercises the rendered detail slot
 *   (fold a hunk, assert its lines left the DOM, unfold it again) so a shot can never
 *   be a stale frame,
 * - writes `assets/screenshots/<lang>/*.png` at 2× device scale.
 *
 * Deterministic: fixed fixtures, fixed viewport, fixed timezone, no random ids and no
 * host paths, so re-running produces the same files.
 */
import { chromium } from 'playwright'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from './serve.mjs'

const OUT_ROOT = fileURLToPath(new URL('../../assets/screenshots/', import.meta.url))
const VIEWPORT = { width: 1200, height: 800 }
const DEVICE_SCALE_FACTOR = 2
const LANGS = ['en', 'zh']

/**
 * One entry per generated file.
 * `target` is the element captured: the whole mock window, the approval card, or just
 * the right sidebar (whose only real content is the plugin's tab).
 */
const SCENES = [
  { scene: 'overview', file: 'overview.png', target: '#app' },
  { scene: 'approval', file: 'approval.png', target: '.approval-card' },
  { scene: 'patch', file: 'patch.png', target: '.approval-card' },
  { scene: 'audit', file: 'audit.png', target: '#rightbar' },
  { scene: 'config', file: 'config.png', target: '#plugin-page' },
]

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

/** Read the IHDR width/height of a PNG buffer. */
function pngSize(buffer) {
  if (buffer.length < 24 || buffer.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('captured file is not a PNG')
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

/** Wait until the harness either signals readiness or reports an error. */
async function waitForHarness(page) {
  await page.waitForFunction(
    () => document.body.dataset.ready === 'true' || Boolean(document.body.dataset.error),
    undefined,
    { timeout: 30000 },
  )
  const error = await page.evaluate(() => document.body.dataset.error ?? '')
  if (error !== '') throw new Error(`harness failed:\n${error}`)
}

/**
 * Prove the detail slot is the live component: fold the first hunk and require its rows
 * to leave the DOM, then unfold and require them back.
 * @param page - harness page.
 */
async function exerciseHunks(page) {
  const header = page.locator('#detail-host .wg-hunkhead').first()
  await header.waitFor({ state: 'visible', timeout: 10000 })
  const before = await page.locator('#detail-host .wg-line').count()
  if (before === 0) throw new Error('the detail slot rendered no diff lines')

  await header.click()
  await page.waitForFunction(
    (expected) => document.querySelectorAll('#detail-host .wg-line').length < expected,
    before,
    { timeout: 5000 },
  )
  await header.click()
  await page.waitForFunction(
    (expected) => document.querySelectorAll('#detail-host .wg-line').length === expected,
    before,
    { timeout: 5000 },
  )
}

async function captureScene(browser, origin, lang, config) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: DEVICE_SCALE_FACTOR,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: lang === 'zh' ? 'zh-CN' : 'en-US',
    timezoneId: 'Asia/Shanghai',
  })
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))
  try {
    await page.goto(`${origin}/tools/screenshot/harness.html?scene=${config.scene}&lang=${lang}`, { waitUntil: 'load' })
    await waitForHarness(page)

    const info = await page.evaluate(() => ({
      auditRows: window.__harness.auditRows(),
      hunkHeaders: window.__harness.hunkHeaders(),
      configInputs: window.__harness.configInputs(),
    }))

    if (config.scene === 'config') {
      // The row's settings page: two switches and two budgets, all live components.
      if (info.configInputs !== 4) throw new Error(`config page rendered ${info.configInputs} inputs, expected 4`)
    } else if (info.auditRows !== 8) {
      throw new Error(`audit tab shows ${info.auditRows} rows, expected 8`)
    }

    const hasCard = config.scene !== 'audit' && config.scene !== 'config'
    if (hasCard) {
      if (info.hunkHeaders.length === 0) throw new Error('the approval card renders no hunk headers')
      await exerciseHunks(page)
    }
    await sleep(120)

    const target = page.locator(config.target).first()
    await target.waitFor({ state: 'visible', timeout: 5000 })
    const buffer = await target.screenshot({ type: 'png' })
    const { width, height } = pngSize(buffer)
    if (width < 200 || height < 120) throw new Error(`captured ${config.file} is suspiciously small (${width}×${height})`)

    const outPath = resolve(OUT_ROOT, lang, config.file)
    await mkdir(dirname(outPath), { recursive: true })
    await writeFile(outPath, buffer)
    if (pageErrors.length > 0) throw new Error(`page errors: ${pageErrors.join('\n')}`)

    const { size } = await stat(outPath)
    console.log(`[screenshot] ${lang}/${config.file}  ${width}×${height}  ${(size / 1024).toFixed(0)} KiB`)
  } finally {
    await context.close()
  }
}

const { server, origin } = await startServer(0)
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const lang of LANGS) {
    for (const config of SCENES) {
      await captureScene(browser, origin, lang, config)
    }
  }
} finally {
  await browser.close()
  server.close()
}
console.log(`[screenshot] done → ${OUT_ROOT}`)
