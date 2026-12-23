// CommonJS. Fake-provider (:4000) helpers shared by the artifact specs.
const { expect } = require('@playwright/test');

const PROVIDER = 'http://localhost:4000';
const CONVO_URL = /\/c\/[0-9a-f-]{36}/;
const DEFAULT_REPLY_TOKENS = 12;   // the plain sentence chat.spec.js asserts, as tokenised by the provider

const configureProvider = (request, data) =>
    request.post(`${PROVIDER}/__config`, { data });

// Back to the base reply, and PROVE it. The provider's reply is one global value shared by every test and every spec file;
// if it stays armed (or REPLY_FILE was set in the shell that started it), every chat.spec test fails far from the cause.
async function resetProviderAndVerify(request, when) {
    const state = await (await configureProvider(request, { reply: null, delayMs: 300 })).json();
    expect(
        state.replyTokens,
        `provider still serves a non-default reply ${when}: REPLY_FILE set in the shell that started it, or an old server.js?`,
    ).toBe(DEFAULT_REPLY_TOKENS);
}

// send, wait until the WHOLE reply is rendered, and until the chat has a real id (so afterEach can delete it).
// `intro`: optional first line of the armed reply to wait for as well.
async function sendAndWaitForReply(chatPage, page, { intro } = {}) {
    await chatPage.send('hi');
    await expect(page.getByText('Done.', { exact: true })).toBeVisible({ timeout: 30_000 });
    if (intro) await expect(page.getByText(intro, { exact: true })).toBeVisible();
    await expect(chatPage.l.stopButton()).toBeHidden();
    await expect(page).toHaveURL(CONVO_URL, { timeout: 15_000 });   // legacy only gets /c/<id> after the stream ends
}

module.exports = { PROVIDER, CONVO_URL, DEFAULT_REPLY_TOKENS, configureProvider, resetProviderAndVerify, sendAndWaitForReply };