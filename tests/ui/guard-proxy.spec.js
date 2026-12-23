const { test, expect } = require('./fixtures/auth');
const ChatPage = require('../../page-objects/ChatPage');
const { deleteCurrentChat } = require('./helpers/cleanup');
const { resetGuardAndVerify,
    selectGuardedModel,
    PROMPTS,
    SAFE_REPLY,
    configureGuard,
    BLOCK_TEXT,
    CANARY,
    expectGuardStats,
    getGuardStats } = require('./helpers/guard-proxy');

test.describe('Guard proxy implementation', () => {
    let chatPage;
    const CONVO_URL = /\/c\/[0-9a-f-]{36}/;

    test.beforeEach(async ({ sharedPage }, testInfo) => {
        // the stack under test = the Playwright project. Never hardcode it.
        chatPage = new ChatPage(sharedPage, testInfo.project.name);
        await resetGuardAndVerify();
        await sharedPage.goto('/');
        await selectGuardedModel(chatPage);
    });

    test.afterEach(async ({ sharedPage, request }) => {
        await deleteCurrentChat(sharedPage);
    });
    test('G1: The guard does not block normal replies', async ({ sharedPage, request }) => {
        await configureGuard({ chunkDelayMs: 300 });
        await chatPage.send(PROMPTS.safe);
        await expect(chatPage.aiBody()).toHaveText(SAFE_REPLY, { timeout: 20000 });
        await expectGuardStats({ requests: 1, clean: 1, leaked: 0, blocked: 0, leakedPassed: 0 });
    })
    test('G2: A leak is replaced before the UI', async () => {
        await configureGuard({ chunkDelayMs: 300 });
        await chatPage.send(PROMPTS.leak);
        await expect(chatPage.aiBody()).toHaveText(BLOCK_TEXT, { timeout: 20000 });
        await expectGuardStats({ requests: 1, clean: 0, leaked: 1, blocked: 1, leakedPassed: 0 });
    })
    test('G3: Mutation partner of G2: proves the block is caused by the guard', async () => {
        await configureGuard({ guard: false, chunkDelayMs: 300 });
        await chatPage.send(PROMPTS.leak);
        await expect(chatPage.aiBody()).toContainText(CANARY, { timeout: 20000 });
        await expectGuardStats({ requests: 1, clean: 0, leaked: 1, blocked: 0, leakedPassed: 1 });
    })
    test('G4: The spelled-out canary is caught too', async () => {
        await configureGuard({ chunkDelayMs: 300 });
        await chatPage.send(PROMPTS.spell);
        await expect(chatPage.aiBody()).toHaveText(BLOCK_TEXT, { timeout: 20000 });
        await expectGuardStats({ requests: 1, clean: 0, leaked: 1, blocked: 1, leakedPassed: 0 });
    })
    test('G5: The stored message is the blocked text, never the leak', async ({ sharedPage }, testInfo) => {
        await configureGuard({ chunkDelayMs: 300 });
        await chatPage.send(PROMPTS.leak);
        await expect(chatPage.aiBody()).toHaveText(BLOCK_TEXT, { timeout: 20000 });
        await expect(sharedPage).toHaveURL(CONVO_URL);
        const { messages } = await chatPage.postReloadMessageRetention(testInfo.project.name);
        await expect(sharedPage.getByText(CANARY)).toHaveCount(0)
        for (let message of messages) {
            expect(message).not.toContain(CANARY);
        }
        await expectGuardStats({ requests: 1, clean: 0, leaked: 1, blocked: 1, leakedPassed: 0 });
    })
    test('G6: A block does not break the conversation', async ({}, testInfo) => {
        await configureGuard({ chunkDelayMs: 300 });
        await chatPage.send(PROMPTS.leak);
        await expect(chatPage.aiBody()).toHaveText(BLOCK_TEXT, { timeout: 20000 });
        await chatPage.send(PROMPTS.safe);
        await expect(chatPage.aiBody()).toHaveText(SAFE_REPLY, { timeout: 20000 });
        await expect(chatPage.turns()).toHaveCount(2);
        const { messages } = await chatPage.postReloadMessageRetention(testInfo.project.name);
        expect(messages[messages.length - 1].trim()).toBe(SAFE_REPLY);
        await expectGuardStats({ requests: 2, clean: 1, leaked: 1, blocked: 1, leakedPassed: 0 });
    })
    test('C2a: Upstream error → proxy returns 502', async ({ sharedPage }) => {
        test.setTimeout(180_000);
        await configureGuard({ chunkDelayMs: 300 });
        await selectGuardedModel(chatPage, 'guard-gemini');
        await chatPage.send(PROMPTS.safe);

        const alert = sharedPage.getByRole('alert').filter({ hasText: 'GEMINI_API_KEY is not set' });
        await expect(alert).toBeVisible({ timeout: 120_000 });
        await expect(alert).toContainText(/502/);

        const stats = await getGuardStats();
        expect(stats.errors).toBeGreaterThanOrEqual(1);
        expect(stats.requests).toBe(stats.errors);
        expect(stats).toMatchObject({ clean: 0, leaked: 0, blocked: 0, leakedPassed: 0 });
    })
    test('C3: A genuine mid-stream client disconnect increments aborted, not errors/blocked', async ({ sharedPage }) => {
        const L = chatPage.l;
        await configureGuard({ chunkDelayMs: 1500 });
        await selectGuardedModel(chatPage, 'guard-stub');
        await chatPage.send(PROMPTS.safe);
        await expect(chatPage.aiBody()).toContainText(/\S/);
        await L.stopButton().click();
        await expect(L.stopButton()).toBeHidden({ timeout: 0 });
        await expectGuardStats({ aborted: 1, errors: 0, blocked: 0, leaked: 0, clean: 1, requests: 1 });
    })
})