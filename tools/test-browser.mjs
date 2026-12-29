import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const origin = 'http://127.0.0.1:8766';
const server = spawn('python3', ['-m', 'http.server', '8766', '--bind', '127.0.0.1'], { stdio: 'ignore' });
let browser;
try {
  for (let attempt = 0; attempt < 30; attempt++) {
    try { if ((await fetch(origin)).ok) break; } catch {}
    if (attempt === 29) throw new Error('Local test server unavailable');
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    // No live form submission, tracking, calls or third-party services during release testing.
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const visible = selector => page.locator(selector).filter({ visible: true }).first();
    const modal = id => page.locator('#' + id + '-modal');
    async function close(id) {
      await page.keyboard.press('Escape');
      assert.equal(await modal(id).getAttribute('aria-hidden'), 'true', id + ' closes');
    }

    await page.goto(origin + '/');
    await page.waitForFunction(() => document.querySelector('[data-vehicle-grid]')?.dataset.initialized === 'true');
    assert.equal(await page.locator('[data-vehicle-grid] .vehicle-card').count(), 6);
    for (const [selector, count] of [
      ['[data-technology-grid] article', 4], ['[data-service-grid] article', 6],
      ['[data-news-grid] article', 4], ['[data-faq-list] details', 4]
    ]) assert.equal(await page.locator(selector).count(), count, selector);
    assert.ok(await page.locator('a[href="tel:0848525352"]').count() >= 5);
    assert.equal(await modal('lead').count(), 0, 'No modal DOM until first use');
    await page.locator('[data-vehicle-next]').click();
    assert.equal(await page.locator('[data-vehicle-grid] .vehicle-card').count(), 5);
    await page.locator('[data-vehicle-filter="suv"]').click();
    assert.ok(await page.locator('[data-vehicle-grid] .vehicle-card').count() > 0);
    await page.locator('[data-vehicle-filter="all"]').click();
    await page.locator('[data-vehicle-search-input]').fill('ATTO 2');
    await page.waitForFunction(() => document.querySelectorAll('[data-vehicle-grid] .vehicle-card').length === 1);
    assert.equal(await page.locator('[data-vehicle-grid] .vehicle-card').getAttribute('data-vehicle-slug'), 'byd-atto-2');
    await page.locator('[data-vehicle-grid] [data-open-modal="lead"]').first().click();
    assert.equal(await modal('lead').getAttribute('aria-hidden'), 'false');
    assert.match(await modal('lead').locator('select[name="vehicle"]').inputValue(), /ATTO 2/i);
    await close('lead');
    await visible('[data-open-modal="calculator"]').click();
    assert.equal(await modal('calculator').getAttribute('aria-hidden'), 'false');
    await page.locator('#reg-price').fill('700000000');
    await page.locator('#registration-calculator button[type="submit"]').click();
    assert.match(await page.locator('#registration-result').innerText(), /Tổng lăn bánh/);
    await close('calculator');
    await visible('[data-open-modal="finance"]').click();
    await page.locator('#fin-price').fill('700000000');
    await page.locator('#finance-calculator button[type="submit"]').click();
    assert.match(await page.locator('#finance-result').innerText(), /Thời hạn vay/);
    await close('finance');

    const faq = page.locator('[data-faq-list] details').nth(1);
    await faq.locator('summary').click();
    assert.notEqual(await faq.getAttribute('open'), null);
    if (width === 390) {
      await page.locator('.menu-toggle').click();
      assert.equal(await page.locator('.mobile-menu').getAttribute('aria-hidden'), 'false');
      await page.locator('.mobile-menu__close').click();
      assert.equal(await page.locator('.mobile-menu').getAttribute('aria-hidden'), 'true');
    }
    await page.goto(origin + '/gioi-thieu/');
    assert.equal(await page.getByRole('heading', { name: 'Menu nhanh', level: 2 }).count(), 1);
    assert.equal(await page.getByRole('link', { name: /Hotline kinh doanh.*0848 52 53 52/ }).filter({ visible: true }).count() >= 1, true);
    await page.goto(origin + '/san-pham/byd-atto-2/');
    assert.equal(await page.getByRole('button', { name: /BYD ATTO 2.*Xem ảnh lớn/i }).count(), 1);
    assert.equal(await page.locator('.vehicle-metric-strip > div > span:not([aria-hidden="true"])').count(), 0);
    await visible('[data-open-modal="lead"]').click();
    assert.equal(await modal('lead').getAttribute('aria-hidden'), 'false');
    assert.deepEqual(errors, [], 'No JavaScript runtime errors');
    await context.close();
    console.log('PASS ' + width + 'px: static home regions, hotline, filter, search, pagination, lead dialog, registration, finance, FAQ, product dialog and navigation.');
  }
} finally {
  await browser?.close();
  server.kill();
}
