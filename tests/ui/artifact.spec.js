const { test, expect } = require('./fixtures/auth');
const ChatPage = require('../../page-objects/ChatPage');
const { deleteCurrentChat } = require('./helpers/cleanup');
const { configureProvider, resetProviderAndVerify, sendAndWaitForReply } = require('./helpers/provider');

const PROVIDER = 'http://localhost:4000';
const CONVO_URL = /\/c\/[0-9a-f-]{36}/;
const DEFAULT_REPLY_TOKENS = 12;   // the plain sentence chat.spec.js asserts, as tokenised by the provider

// Same text as artifact-reply.txt. Kept in the spec so the test does not depend on how the provider was started.
const ARTIFACT_REPLY = [
    'Here is a note.',
    ':::artifact{identifier="hello" type="text/markdown" title="Hello"}',
    '```',
    'Hello artifact',
    '```',
    ':::',
    'Done.',
].join('\n');

// Needs internet: the preview loads from codesandbox.io (and marked from cdn.jsdelivr.net on v0.8.4 / v0.8.9).
test.describe('S10: artifact card and panel', () => {
    let chatPage;

    test.beforeEach(async ({ sharedPage, request }, testInfo) => {
        chatPage = new ChatPage(sharedPage, testInfo.project.name);
        await resetProviderAndVerify(request, 'before arming');   // preflight: fail HERE, with a clear message, if the provider is poisoned
        await configureProvider(request, { reply: ARTIFACT_REPLY, delayMs: 100 });
        await sharedPage.goto('/');
        await chatPage.modelSelect();
    });

    test.afterEach(async ({ sharedPage, request }) => {
        try {
            await deleteCurrentChat(sharedPage);
        } finally {
            // never leave the artifact reply armed: chat.spec.js asserts the default sentence
            await resetProviderAndVerify(request, 'after reset');
        }
    });

    // The panel may open by itself while the artifact streams. Clicking the card when it is already open would CLOSE it.
    const ensurePanelOpen = async () => {
        const L = chatPage.l;
        const autoOpened = await L.codeTab().waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false);
        if (!autoOpened) await L.artifactCard().click();
        await expect(L.codeTab()).toBeVisible();
        await expect(L.previewTab()).toBeVisible();
    };

    test('S10a: artifact card, panel and Code tab', async ({ sharedPage }, testInfo) => {
        const L = chatPage.l;
        sendAndWaitForReply(chatPage, sharedPage, { intro: 'Here is a note.' })
        await expect(L.artifactCard()).toBeVisible();

        await ensurePanelOpen();
        if (testInfo.project.name === 'v0.8.9') {
            await expect(L.artifactsPanel()).toBeVisible();   // testid exists on v0.8.9 only
        }

       await L.codeTab().click();
        await expect(sharedPage.locator('body')).toContainText('Hello artifact');   // only the Code view shows the artifact source
        await L.previewTab().click();
        await L.refreshButton().waitFor({ state: 'visible' });
        await expect(L.refreshButton()).toBeVisible();
        await expect(L.downloadButton()).toBeVisible();
        await expect(L.closePanelButton()).toBeVisible();

        await L.closePanelButton().first().click();
        await expect(L.codeTab()).toBeHidden();
    });

    test('S10b: Preview tab renders the markdown', async ({ sharedPage }, testInfo) => {
        // rc1 cannot render the preview (known upstream cause). Only THIS test carries the expected failure;
        // S10a keeps rc1's card, panel and Code tab covered positively.
        test.fail(testInfo.project.name === 'rc1', 'rc1 cannot render the artifact preview (known upstream cause)');
        test.setTimeout(120_000);   // the Sandpack relay is slow and external

        const L = chatPage.l;
        sendAndWaitForReply(chatPage, sharedPage, { intro: 'Here is a note.' })
        await ensurePanelOpen();
        await L.previewTab().click();

        await expect(async () => {
            if (await sharedPage.getByText('Unable to load this preview').isVisible()) {
                throw new Error('INFRA, not a product result: Sandpack relay failed ("Unable to load this preview")');
            }
            await expect(L.renderTarget().locator('p')).toHaveText('Hello artifact', { timeout: 2_000 });
        }).toPass({ intervals: [1_000], timeout: 90_000 });
    });
});
