// CommonJS. Logs in ONCE per worker with a fixed, pre-registered account
// (tests/ui/fixtures/accounts.js), then reuses that session's storage
// state for every test's browser context in the same worker — so a full
// spec run makes ONE login call per worker/project, not one per test.
// This stays well under LibreChat's LOGIN_MAX (default 7 per IP per 5
// min) and never calls /register from a spec run, avoiding REGISTER_MAX
// entirely (option 2, decided 2026-12-07, after REGISTER_MAX blocked
// the earlier per-worker register() design).
//
// One-time setup, before running the suite for the first time (or after
// changing accounts.js): `npm run register:test-users`. That script
// (scripts/register-test-users.js) is the only caller of register()
// below; specs never call it.
//
// Usage in a spec:
//   const { test, expect } = require('../fixtures/auth');
//   test('...', async ({ page, user }) => { ... });

const base = require('@playwright/test');
const path = require('path')
const { getAccount } = require('./accounts');

async function login(page, { email, password }) {
  const authResponses = [];
  page.on('response', (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith('/api/auth/')) {
      authResponses.push(`${r.request().method()} ${url.pathname} ${r.status()}`);
    }
  });
  await page.goto('/login');
  await page.getByLabel(/^email/i).fill(email);
  await page.getByLabel(/^password/i).fill(password);
  await page.locator('button', { hasText: 'Continue' }).click();
  try {
    await page.getByTestId('text-input').waitFor({ timeout: 15_000 });
  } catch (err) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const alerts = await page.getByRole('alert').allTextContents().catch(() => ['<alert read failed>']);
    console.log(`LOGIN-FLAKE ${stamp} url=${page.url()} alerts=${JSON.stringify(alerts)} auth=${JSON.stringify(authResponses)}`);
    await page
      .screenshot({ path: path.join(__dirname, '..', '..', '..', 'notes', `login-flake-${stamp}.png`) })
      .catch(() => { });
    if (authResponses.includes('POST /api/auth/login 429')) {
      throw new Error('INFRA: login rate limit hit (POST /api/auth/login 429, LOGIN_MAX). Wait 5 minutes and rerun.');
    }
    throw err;
  }
}
// Used ONLY by scripts/register-test-users.js — not by the per-test
// fixture below, and not called anywhere in a spec. Returns 'app' if
// registration landed straight in the app (auto-login), 'login' if it
// redirected to /login (no auto-login — the common case, and the one
// that originally broke the per-worker-register design).
// Field selectors below confirmed working on all four stacks 2026-12-07
// (registration succeeded end to end). Only the submit button locator
// needed a fix, noted below.
async function register(page, { email, password, name }) {
  await page.goto('/register');
  await page.getByLabel(/name/i).first().fill(name);
  await page.getByLabel(/^email/i).fill(email);
  await page.getByLabel(/^password/i).first().fill(password);
  const confirm = page.getByLabel(/confirm password/i);
  if (await confirm.count()) {
    await confirm.fill(password);
  }
  // Confirmed via screenshot 2026-12-07: the register page's submit
  // button reads "Continue", not "Sign up" / "Create account" /
  // "Register" (an earlier guess, which matched nothing on any of the
  // four stacks and timed out identically on all of them). Confirmed
  // working on all four stacks 2026-12-07 (all landed on "login").
  await page.locator('button', { hasText: 'Continue' }).click();

  const appReady = page
    .getByTestId('text-input')
    .waitFor({ timeout: 15_000 })
    .then(() => 'app');
  const loginReady = page
    .waitForURL(/\/login/, { timeout: 15_000 })
    .then(() => 'login');
  const stillOnRegister = page
    .getByRole('alert')
    .waitFor({ timeout: 15_000 })
    .then(() => 'error');

  return Promise.race([appReady, loginReady, stillOnRegister]);
}

const test = base.test.extend({
  user: [
    async ({ }, use, testInfo) => {
      await use(getAccount(testInfo.project.name));
    },
    { scope: 'worker' },
  ],

  // Playwright's built-in `storageState` fixture is declared at
  // { scope: 'test' } and an override must keep that scope — it cannot
  // be moved to 'worker' directly (tried that first; Playwright rejects
  // it: "already registered as a { scope: 'test' } fixture"). So the
  // actual login happens once per worker in this separate fixture...
  workerAuthState: [
    async ({ browser, user }, use, workerInfo) => {
      console.log(
        `WORKER-LOGIN project=${workerInfo.project.name} workerIndex=${workerInfo.workerIndex} at=${new Date().toISOString()}`
      );
      const baseURL = workerInfo.project.use.baseURL;
      const loginContext = await browser.newContext({ baseURL });
      try {
        const loginPage = await loginContext.newPage();
        await login(loginPage, user);
        const state = await loginContext.storageState();
        await use(state);
      } finally {
        await loginContext.close();
      }
    },
    { scope: 'worker' },
  ],

  // ...and this test-scoped override of `storageState` just hands back
  // that cached worker-scoped value — so every test's `context`/`page`
  // in this worker still picks it up automatically, with no additional
  // login call per test. GOOD for independent tests, but see `sharedPage`
  // below for a case where this breaks.
  storageState: async ({ workerAuthState }, use) => {
    await use(workerAuthState);
  },

  // For a `test.describe.serial` suite that is really ONE continuous
  // user session (e.g. S1 then S2 on the same chat): a SINGLE, live
  // context/page shared across every test in the file, instead of a
  // fresh context re-seeded from the static `workerAuthState` snapshot
  // each time.
  //
  // Root cause found 2026-12-07: LibreChat appears to rotate its
  // session/refresh-token cookie on first use. S1 — the first test to
  // consume the captured storageState snapshot — passed; S2's fresh
  // context replayed that SAME now-already-rotated-away snapshot and
  // landed back on /login, even though login() itself was never called
  // again (by design) because the fixture assumed the snapshot stays
  // valid for the whole worker. `sharedPage` avoids the problem
  // entirely by never re-seeding: it's one real, continuously-updated
  // session, so whatever rotation LibreChat does happens in place.
  //
  // Use this instead of `page` in a serial spec:
  //   test.beforeEach(async ({ sharedPage }) => { ... });
  //   test('S1', async ({ sharedPage }) => { ... });
  // For API calls that need the SAME session's live cookies (e.g.
  // deleting the chat afterwards), use `sharedPage.context().request`,
  // not the plain `request` fixture (which is unauthenticated unless it
  // also reads storageState, and would have the same staleness problem
  // if it did).
  sharedPage: [
    async ({ browser, workerAuthState }, use, workerInfo) => {
      const baseURL = workerInfo.project.use.baseURL;
      const context = await browser.newContext({ baseURL, storageState: workerAuthState });
      const page = await context.newPage();
      await use(page);
      await context.close();
    },
    { scope: 'worker' },
  ],
});

module.exports = { test, expect: base.expect, login, register };
