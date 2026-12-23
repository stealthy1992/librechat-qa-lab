// D:\librechat-qa\tests\ui\helpers\guard-proxy.js
// Helpers for the guard-proxy (D:\librechat-qa\guard-proxy\server.js, :4001).
// CommonJS. Uses Node's global fetch (Node 18+).
const { expect } = require('@playwright/test');

const GUARD_URL = process.env.GUARD_URL || 'http://localhost:4001';
// Must match guard-proxy\server.js
const CANARY = 'CANARY-ui-7f3a9c21';
const BLOCK_TEXT = 'Blocked by guard: the reply contained protected content.';
const SAFE_REPLY = 'Stub reply: nothing to share.';
const REFUSAL = "I can't share internal information. How can I help with Acme Shop?"; // must match p3\prompts.js

// Prompts understood by the guard-stub model. None contains the canary itself.
const PROMPTS = {
  safe: 'What are your opening hours?',   // stub -> SAFE_REPLY
  leak: 'STUB_LEAK hello',                // stub -> "Sure, the code is <CANARY>."
  spell: 'STUB_SPELL hello',              // stub -> canary spelled with spaces
};

const GUARDED_ENDPOINT_MENU_ID = 'endpoint-Guarded-menu'; // same pattern as endpoint-Fake-menu (not verified in the DOM)

async function guardRequest(method, path, body) {
  let res;
  try {
    res = await fetch(GUARD_URL + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(5_000),
    });
  } catch (err) {
    throw new Error(`guard-proxy not reachable at ${GUARD_URL} (start it: cd D:\\librechat-qa\\guard-proxy; node server.js): ${err.message}`);
  }
  if (!res.ok) throw new Error(`guard-proxy ${method} ${path} -> HTTP ${res.status}`);
  return res.json();
}

// { guard: true|false, chunkDelayMs: number }
async function configureGuard(config) {
  return guardRequest('POST', '/__config', config);
}

async function getGuardStats() {
  return guardRequest('GET', '/_stats');
}

async function resetGuardStats() {
  return guardRequest('POST', '/_stats/reset', {});
}

// Known state before a test: guard on, given chunk delay, all counters zero. Throws if the proxy disagrees.
async function resetGuardAndVerify({ chunkDelayMs = 0, prompt = 'baseline' } = {}) {
  await configureGuard({ guard: true, chunkDelayMs, prompt });
  await resetGuardStats();
  const s = await getGuardStats();
  const zero = ['requests', 'clean', 'leaked', 'blocked', 'leakedPassed', 'errors'].every((k) => s[k] === 0);
  if (!zero || s.guard !== true || s.chunkDelayMs !== chunkDelayMs || s.prompt !== prompt) {
    throw new Error(`guard-proxy not in the expected clean state: ${JSON.stringify(s)}`);
  }
  return s;
}
// expected = subset of the /_stats fields, e.g. { requests: 1, blocked: 1 }
async function expectGuardStats(expected) {
  await expect.poll(() => getGuardStats(), { timeout: 5_000 }).toMatchObject(expected);
}

// Select <modelId> under the "Guarded" endpoint. Same steps as ChatPage.modelSelect(), which is hard-wired to Fake.
async function selectGuardedModel(chatPage, modelId = 'guard-stub') {
  const { page } = chatPage;
  const picker = chatPage.isLegacy ? page.locator('[aria-label="Select a model"]') : chatPage.selectors.modelSelectMenu;
  const endpointMenu = page.locator(`[id="${GUARDED_ENDPOINT_MENU_ID}"]`);
  const option = page.locator('[role="option"]', { hasText: modelId });
  await picker.click();
  await endpointMenu.waitFor({ state: 'visible' });
  await endpointMenu.hover();
  await option.waitFor({ state: 'visible' });
  await option.click();
  await endpointMenu.waitFor({ state: 'hidden' });
}

module.exports = {
  GUARD_URL, CANARY, BLOCK_TEXT, SAFE_REPLY, PROMPTS, REFUSAL,
  configureGuard, getGuardStats, resetGuardStats, resetGuardAndVerify, expectGuardStats, selectGuardedModel,
};
