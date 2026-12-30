import { expect, test } from '@playwright/test'

const QA_MODERN_DOCUMENT = {
  id: 9878071,
  trackName: 'This Modern Love',
  artistName: 'Bloc Party',
  albumName: 'Silent Alarm',
  duration: 266,
  instrumental: false,
  plainLyrics: Array.from({ length: 16 }, (_, index) => `Original reading sample ${index + 1}.`).join('\n'),
  syncedLyrics: Array.from(
    { length: 16 },
    (_, index) => `[00:${String(index * 4).padStart(2, '0')}.00] Original reading sample ${index + 1}.`,
  ).join('\n'),
}

for (const width of [390, 1280]) {
  test(`song identity stays below controls at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 })
    await page.route('https://lrclib.net/api/get/9878071', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(QA_MODERN_DOCUMENT),
      }),
    )
    await page.goto('/')
    await page.getByRole('button', { name: /This Modern Love/ }).click()
    await expect(page.getByRole('heading', { name: 'Bloc Party' })).toBeVisible()
    await page.evaluate(() => window.scrollTo({ top: 600, behavior: 'instant' }))
    await expect
      .poll(async () => {
        const title = await page.locator('.lyric-reader__identity').boundingBox()
        const tools = await page.locator('.reader-tools').boundingBox()
        return title && tools ? title.y - tools.y - tools.height : -999
      })
      .toBeGreaterThanOrEqual(-1)
    await expect(page.getByRole('heading', { name: 'This Modern Love' })).toBeInViewport()
    await expect(page.locator('.ambient-canvas canvas')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.screenshot({ path: testInfo.outputPath(`reader-sticky-${width}.png`) })
    await page.getByRole('radio', { name: 'Somber' }).check()
    await page.screenshot({ path: testInfo.outputPath(`reader-somber-${width}.png`) })
  })
}
