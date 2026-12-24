/**
 * E2E Test: Scoreboard Evidence Layout & Page Timing
 *
 * Guards what players actually see on the venue display: every evidence
 * summary must be readable (not cut off by the ticker, not covered by a
 * neighbouring card), and pages must stay up long enough to read.
 *
 * Runs the REAL public/scoreboard.html with REAL ALN-TokenData summaries in a
 * real browser (layout cannot be asserted in jsdom). The network boundary is
 * stubbed (page.route + a socket.io stand-in), so no orchestrator is started
 * and no session data is touched.
 *
 * Timing uses Playwright's fake clock for JS timers. CSS/WAAPI animation
 * progress is NOT faked and runs in real time.
 *
 * @group scoreboard
 */

/* global state, elements, renderPage -- scoreboard.html globals used inside page.evaluate() */

const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

test.skip(({ isMobile }) => isMobile, 'Layout is asserted at fixed display sizes (desktop project)');

const ORIGIN = 'https://scoreboard.test';
const HTML = fs.readFileSync(path.join(__dirname, '../../../public/scoreboard.html'), 'utf8');
const TOKENS = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../../ALN-TokenData/tokens.json'), 'utf8')
);

const T0 = new Date('2026-01-01T18:00:00Z').getTime();
const VENUE_DISPLAY = { width: 1920, height: 1080 };
const PAGE_MS = 20000;
const SCROLL_MS = 4000;

const SOCKET_STUB = `
  window.__handlers = {};
  window.io = () => ({
    connected: true,
    on(event, fn) { (window.__handlers[event] = window.__handlers[event] || []).push(fn); },
    onAny() {}, emit() {}, removeAllListeners() {}, disconnect() {},
  });
  window.__emit = (event, data) => window.__handlers[event].forEach(fn => fn({ event, data }));
`;

/**
 * One detective transaction per real token, a minute apart. Characters are
 * interleaved (everyone's first memory, then everyone's second, ...) because
 * that is how a game looks: many characters with a few memories each.
 */
const seenPerOwner = {};
const ALL_EVIDENCE = Object.entries(TOKENS)
  .filter(([, token]) => token.owner && token.summary)
  .map(([tokenId, token]) => {
    seenPerOwner[token.owner] = (seenPerOwner[token.owner] || 0) + 1;
    return { tokenId, token, round: seenPerOwner[token.owner] };
  })
  .sort((a, b) => a.round - b.round)
  .map(({ tokenId, token }, i) => ({
    id: `tx-${i}`,
    tokenId,
    teamId: 'Evidence Team',
    mode: 'detective',
    owner: token.owner,
    summary: token.summary,
    timestamp: new Date(T0 - (1000 - i) * 60000).toISOString(),
  }));

async function openScoreboard(page, { viewport = VENUE_DISPLAY, evidence = [] } = {}) {
  await page.setViewportSize(viewport);
  // Alternate the extremes so neighbouring cards always tilt towards each other.
  await page.addInitScript(() => {
    let n = 0;
    Math.random = () => (n++ % 2 ? 0.999 : 0);
  });
  await page.route('**/*', (route) => {
    const { pathname, origin } = new URL(route.request().url());
    if (origin !== ORIGIN) return route.abort(); // web fonts: offline venue
    if (pathname === '/scoreboard') return route.fulfill({ contentType: 'text/html', body: HTML });
    if (pathname === '/socket.io/socket.io.js') {
      return route.fulfill({ contentType: 'text/javascript', body: SOCKET_STUB });
    }
    if (pathname === '/api/admin/auth') return route.fulfill({ json: { token: 'test' } });
    if (pathname === '/api/tokens') return route.fulfill({ json: { tokens: TOKENS } });
    return route.abort();
  });
  await page.clock.install({ time: T0 });
  await page.goto(`${ORIGIN}/scoreboard?kiosk=true`);
  await page.waitForFunction(() => window.__handlers?.['sync:full']);
  // Freeze JS time well past the load animations.
  await page.clock.pauseAt(T0 + 60000);
  await showEvidence(page, evidence);
}

async function showEvidence(page, evidence) {
  await page.evaluate((recentTransactions) => window.__emit('sync:full', {
    session: { id: 'layout-session' }, scores: [], recentTransactions,
  }), evidence);
}

const currentPage = (page) => page.evaluate(() => state.currentPage);
const pageCount = (page) => page.evaluate(() => state.pages.length);
const pagesOnScreen = (page) => page.locator('.evidence-page').count();

/** Summaries with any word cut off by, or hidden behind, something else. */
function findUnreadable(page) {
  return page.evaluate(() => {
    const area = elements.evidenceContent.getBoundingClientRect();
    const bad = { cutOff: [], covered: [] };
    for (let i = 0; i < state.pages.length; i++) {
      renderPage(i);
      document.querySelectorAll('.character-group__entry').forEach((entry) => {
        const card = entry.closest('.character-group');
        const text = entry.lastChild;
        const problems = new Set();
        for (const m of text.data.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(text, m.index);
          range.setEnd(text, m.index + m[0].length);
          const box = range.getBoundingClientRect();
          const x = box.left + box.width / 2;
          for (const y of [box.top + box.height * 0.2, box.top + box.height * 0.8]) {
            if (y < area.top || y > area.bottom) problems.add('cutOff');
            else {
              const top = document.elementFromPoint(x, y)?.closest('.character-group');
              if (top && top !== card) problems.add('covered');
            }
          }
        }
        problems.forEach((p) => bad[p].push(text.data.trim().slice(0, 50)));
      });
    }
    return bad;
  });
}

test.describe('Scoreboard evidence readability', () => {
  // Which cards share a page changes with every exposure, so check the board as
  // it grows through a game rather than at one hand-picked size.
  const STAGES = [5, 10, 15, 20, 25, 30, 40, 50, 60, 70, ALL_EVIDENCE.length];

  for (const viewport of [VENUE_DISPLAY, { width: 1280, height: 720 }, { width: 3840, height: 2160 }]) {
    test(`every summary is fully visible throughout a game at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await openScoreboard(page, { viewport });
      const problems = {};
      for (const exposed of STAGES) {
        await showEvidence(page, ALL_EVIDENCE.slice(0, exposed));
        const { cutOff, covered } = await findUnreadable(page);
        if (cutOff.length || covered.length) problems[`${exposed} exposed`] = { cutOff, covered };
      }
      expect(problems).toEqual({});
    });
  }

  test('summary text is 20px on a 1080p display', async ({ page }) => {
    await openScoreboard(page, { evidence: ALL_EVIDENCE.slice(0, 5) });
    await expect(page.locator('.character-group__entry').first()).toHaveCSS('font-size', '20px');
  });

  test('pages are recalculated when late web fonts change text height', async ({ page }) => {
    await openScoreboard(page, { evidence: ALL_EVIDENCE.slice(0, 20) });
    const before = await pageCount(page);
    await page.addStyleTag({ content: '.character-group__entry { line-height: 3 !important; }' });
    await page.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone')));
    expect(await pageCount(page)).toBeGreaterThan(before);
    expect(await findUnreadable(page)).toEqual({ cutOff: [], covered: [] });
  });
});

test.describe('Scoreboard evidence page timing', () => {
  for (const { label, count, min, max } of [
    { label: 'few pages', count: 10, min: 2, max: 3 },
    { label: 'many pages', count: ALL_EVIDENCE.length, min: 4, max: Infinity },
  ]) {
    test(`each page gets 20 seconds with ${label}`, async ({ page }) => {
      await openScoreboard(page, { evidence: ALL_EVIDENCE.slice(0, count) });
      const pages = await pageCount(page);
      expect(pages).toBeGreaterThanOrEqual(min);
      expect(pages).toBeLessThanOrEqual(max);

      await page.clock.runFor(PAGE_MS - 100);
      expect(await currentPage(page)).toBe(0);
      await page.clock.runFor(600);
      expect(await currentPage(page)).toBe(1);
      await page.clock.runFor(PAGE_MS - 1000);
      expect(await currentPage(page)).toBe(1);
      await page.clock.runFor(1000);
      expect(await currentPage(page)).toBe(2 % pages);
    });
  }

  test('a batch of new evidence stays on page 1 until 20 seconds after the last token', async ({ page }) => {
    await openScoreboard(page, { evidence: ALL_EVIDENCE.slice(0, 20) });
    await page.clock.runFor(PAGE_MS + SCROLL_MS + 500);
    expect(await currentPage(page)).toBe(1);

    for (const tx of ALL_EVIDENCE.slice(20, 23)) {
      await page.evaluate((transaction) => window.__emit('transaction:new', { transaction }), {
        ...tx, timestamp: new Date(T0 + 120000).toISOString(),
      });
      await page.clock.runFor(8000);
      expect(await currentPage(page)).toBe(0);
    }
    await page.clock.runFor(PAGE_MS - 8000 - 500);
    expect(await currentPage(page)).toBe(0);
    await page.clock.runFor(1000);
    expect(await currentPage(page)).toBe(1);
  });

  test('pages start turning when late web fonts push evidence onto a second page', async ({ page }) => {
    await openScoreboard(page, { evidence: ALL_EVIDENCE.slice(0, 5) });
    expect(await pageCount(page)).toBe(1);
    await page.addStyleTag({ content: '.character-group__entry { line-height: 5 !important; }' });
    await page.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone')));
    expect(await pageCount(page)).toBeGreaterThan(1);
    await page.clock.runFor(PAGE_MS + 100);
    expect(await currentPage(page)).toBe(1);
  });
});

test.describe('Scoreboard timed page change', () => {
  const tops = (page) => page.evaluate(() =>
    [...document.querySelectorAll('.evidence-page')].map((el) => el.getBoundingClientRect().top));

  async function openMidScroll(page) {
    await openScoreboard(page, { evidence: ALL_EVIDENCE });
    await page.clock.runFor(PAGE_MS + 100);
    expect(await pagesOnScreen(page)).toBe(2);
  }

  test('old page scrolls up with the next page following it', async ({ page }) => {
    await openScoreboard(page, { evidence: ALL_EVIDENCE });
    const [restTop] = await tops(page);
    const firstOwner = await page.locator('.character-group__name').first().textContent();

    await page.clock.runFor(PAGE_MS + 100);
    // Real-time animation: both pages move up together, old one above.
    await expect(async () => {
      const [outgoing, incoming] = (await tops(page)).sort((a, b) => a - b);
      expect(outgoing).toBeLessThan(restTop - 20);
      expect(incoming).toBeGreaterThan(restTop);
    }).toPass({ timeout: SCROLL_MS });
    await expect(page.locator('.character-group__name').filter({ hasText: firstOwner }).first()).toBeAttached();

    await page.clock.runFor(SCROLL_MS);
    expect(await pagesOnScreen(page)).toBe(1);
    await expect.poll(async () => Math.round((await tops(page))[0]), { timeout: SCROLL_MS + 2000 })
      .toBe(Math.round(restTop));
  });

  test('cards do not jump when the scroll finishes', async ({ page }) => {
    await openMidScroll(page);
    const tilts = () => page.locator('#evidencePage .character-group')
      .evaluateAll((els) => els.map((el) => el.dataset.owner + el.style.transform));
    const during = await tilts();
    await page.clock.runFor(SCROLL_MS);
    expect(await tilts()).toEqual(during);
  });

  test('new evidence during a scroll cuts straight to that evidence', async ({ page }) => {
    await openMidScroll(page);
    await page.evaluate((transaction) => window.__emit('transaction:new', { transaction }), {
      ...ALL_EVIDENCE[0],
      id: 'tx-new', tokenId: 'new', summary: 'BRAND NEW EVIDENCE', timestamp: new Date(T0 + 120000).toISOString(),
    });
    await page.clock.runFor(500);
    expect(await pagesOnScreen(page)).toBe(1);
    expect(await currentPage(page)).toBe(0);
    await expect(page.locator('#evidencePage')).toContainText('BRAND NEW EVIDENCE');
  });

  test('GM navigation during a scroll switches quickly, without a second scroll', async ({ page }) => {
    await openMidScroll(page);
    await page.evaluate(() => window.__emit('scoreboard:page', { action: 'next' }));
    await page.clock.runFor(500);
    expect(await currentPage(page)).toBe(2);
    expect(await pagesOnScreen(page)).toBe(1);
  });

  test('clearing the board during a scroll leaves only the empty state', async ({ page }) => {
    await openMidScroll(page);
    await showEvidence(page, []);
    expect(await pagesOnScreen(page)).toBe(1);
    await expect(page.locator('.evidence-empty')).toBeVisible();
  });
});
