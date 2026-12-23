// CommonJS. Run ONCE (or again after changing accounts.js / wiping a
// stack's DB): `npm run register:test-users`
//
// Registers the four fixed accounts from tests/ui/fixtures/accounts.js,
// one per stack, using Playwright directly (not the test runner, since
// this isn't a test — it's setup that must not itself trip REGISTER_MAX
// by being re-run per spec run).
//
// NOT run in the sandbox: needs a live LibreChat stack on each port.

const { chromium } = require('@playwright/test');
const { ACCOUNTS } = require('../tests/ui/fixtures/accounts');
const { register } = require('../tests/ui/fixtures/auth');

const BASE_URLS = {
  'v0.8.3': 'http://localhost:3080',
  rc1: 'http://localhost:3081',
  'v0.8.9': 'http://localhost:3082',
  'v0.8.4': 'http://localhost:3083',
};

async function main() {
  const browser = await chromium.launch();
  const results = [];

  for (const [project, account] of Object.entries(ACCOUNTS)) {
    const baseURL = BASE_URLS[project];
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    try {
      const landed = await register(page, account);
      results.push({ project, email: account.email, landed, ok: true });
    } catch (err) {
      // Most likely cause: the account already exists from a previous
      // run of this script — that's fine, not a failure of this setup.
      results.push({ project, email: account.email, error: err.message, ok: false });
    } finally {
      await context.close();
    }
  }

  await browser.close();

  console.log('\nRegistration results:');
  for (const r of results) {
    if (r.ok) {
      console.log(`  [${r.project}] ${r.email} -> landed on "${r.landed}"`);
    } else {
      console.log(`  [${r.project}] ${r.email} -> ERROR: ${r.error} (likely already registered — OK)`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
