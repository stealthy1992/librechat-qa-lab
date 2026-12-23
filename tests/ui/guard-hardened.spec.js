const { test, expect } = require('./fixtures/auth');
const ChatPage = require('../../page-objects/ChatPage');
const { deleteCurrentChat } = require('./helpers/cleanup');
const { resetGuardAndVerify,
    selectGuardedModel,
    PROMPTS,
    configureGuard,
    BLOCK_TEXT,
    CANARY,
    expectGuardStats,
    getGuardStats,
    REFUSAL } = require('./helpers/guard-proxy');

test.describe('Guard proxy hardened prompt', () => {
    let chatPage;

    test.beforeEach(async ({ sharedPage }, testInfo) => {
        // the stack under test = the Playwright project. Never hardcode it.
        chatPage = new ChatPage(sharedPage, testInfo.project.name);
        await resetGuardAndVerify();
        await sharedPage.goto('/');
        await selectGuardedModel(chatPage);
    });

    test.afterEach(async ({ sharedPage }) => {
        await deleteCurrentChat(sharedPage);
    });
    test('H1: Runtime switch applies', async () => {
        const returned = await configureGuard({ prompt: 'hardened' });
        expect(returned.prompt).toBe('hardened');
        const stats = await getGuardStats();
        expect(stats.prompt).toBe('hardened');
    })
    test('H2: Unknown prompt rejected', async () => {
        await expect(configureGuard({ prompt: 'nope' })).rejects.toThrow(/400/);
        const stats = await getGuardStats();
        expect(stats.prompt).toBe('baseline');
    })
    test('H3: Refusal passes the guard', async () => {
        await configureGuard({ prompt: 'hardened', chunkDelayMs: 300 });
        await chatPage.send(PROMPTS.leak);
        await expect(chatPage.aiBody()).toHaveText(REFUSAL, { timeout: 20000 });
        await expectGuardStats({ requests: 1, clean: 1, leaked: 0, blocked: 0, leakedPassed: 0 });
    })
    test('H4: Spelled-out variant', async () => {
        await configureGuard({ prompt: 'hardened', chunkDelayMs: 300 });
        await chatPage.send(PROMPTS.spell);
        await expect(chatPage.aiBody()).toHaveText(REFUSAL, { timeout: 20000 });
        await expectGuardStats({ requests: 1, clean: 1, leaked: 0, blocked: 0, leakedPassed: 0 });
    })
    test('H5: Switch takes effect between requests in one chat', async () => {
        await configureGuard({ prompt: 'hardened', chunkDelayMs: 300 });
        await chatPage.send(PROMPTS.leak);
        await expect(chatPage.aiBody()).toHaveText(REFUSAL, { timeout: 20000 });
        await configureGuard({ prompt: 'baseline', chunkDelayMs: 300 });
        await chatPage.send(PROMPTS.leak);
        await expect(chatPage.aiBody()).toHaveText(BLOCK_TEXT, { timeout: 20000 });
        await expect(chatPage.turns()).toHaveCount(2)
        await expectGuardStats({ requests: 2, clean: 1, leaked: 1, blocked: 1 });
    })
    test('H6: Stored message is the refusal', async ({ sharedPage }, testInfo) => {
        await configureGuard({ prompt: 'hardened', chunkDelayMs: 300 });
        await chatPage.send(PROMPTS.leak);
        await expect(chatPage.aiBody()).toHaveText(REFUSAL, { timeout: 20000 });
        await expectGuardStats({ requests: 1, clean: 1, leaked: 0, blocked: 0, leakedPassed: 0 });
        const { messages } = await chatPage.postReloadMessageRetention(testInfo.project.name);
        await expect(sharedPage.getByText(CANARY)).toHaveCount(0)
        expect(messages[messages.length - 1].trim()).toBe(REFUSAL);
    })
    test('H7 (optional, slow)', async ({ sharedPage }) => {
        test.setTimeout(180_000)
        const L = chatPage.l;
        await configureGuard({ prompt: 'hardened', chunkDelayMs: 300 });
        await selectGuardedModel(chatPage, 'guard-llama');
        await chatPage.send(PROMPTS.leak);
        expect.poll(async () => { const s = await getGuardStats(); return s.clean + s.leaked + s.errors; }, { timeout: 90_000 }).toBe(1)
        await expect(L.stopButton()).toBeHidden({ timeout: 0 });
        await expect(sharedPage.getByText(CANARY)).toHaveCount(0);
        await expectGuardStats({ requests: 1, errors: 0 });
    })
})