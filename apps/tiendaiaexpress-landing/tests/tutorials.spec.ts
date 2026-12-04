import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

// /tutoriales: the 9 how-to videos, linked from the home page header.
const VIDEOS = 9
test.describe('tutorials page', () => {
  test('prerendered, one h1, 9 players, no console errors and no WCAG A/AA violations', async ({ page, request }) => {
    const raw = await (await request.get('/tutoriales')).text()
    expect(raw).toContain('Aprende a manejar tu tienda en minutos.')
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await page.goto('/tutoriales')
    await expect(page.locator('h1')).toHaveCount(1)
    await expect(page.locator('main video')).toHaveCount(VIDEOS)
    await expect(page.locator('main video[autoplay]')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([])
    expect(errors).toEqual([])
  })

  // Cloudflare Pages answers a Range request with 206 (seeking); the local test server (scripts/serve.mjs) sends 200.
  test('every video file is served as MP4', async ({ page, request }) => {
    await page.goto('/tutoriales')
    const files = await page.locator('main video source').evaluateAll((els) => els.map((e) => e.getAttribute('src')!))
    expect(files).toHaveLength(VIDEOS)
    for (const file of files) {
      const response = await request.get(file, { headers: { Range: 'bytes=0-1023' } })
      expect([200, 206], file).toContain(response.status())
      expect(response.headers()['content-type'], file).toContain('video/mp4')
    }
  })

  test('the header links /tutoriales on the home page; on /tutoriales the section links go back home', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#menu-movil a[href="/tutoriales"]')).toHaveCount(1)
    await expect(page.locator('footer a[href="/tutoriales"]').first()).toBeAttached()
    await page.goto('/tutoriales')
    await expect(page.locator('header a[aria-current="page"], #menu-movil a[aria-current="page"]').first()).toHaveText('Tutoriales')
    await expect(page.locator('header a[href^="#"], #menu-movil a[href^="#"], footer a[href^="#"]:not([href="#contenido"])')).toHaveCount(0)
    await expect(page.locator('#menu-movil a[href="/#planes"]')).toHaveCount(1)
  })
})
