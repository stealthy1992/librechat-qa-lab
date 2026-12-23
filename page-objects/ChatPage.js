const { getLocators } = require('../tests/ui/helpers/locators');
const { expect, test } = require('../tests/ui/fixtures/auth');
const { openSecondTab } = require('../tests/ui/helpers/two-tabs');

const LEGACY_VERSIONS = ['v0.8.3', 'rc1', 'v0.8.4'];
const FULL_TEXT = 'This is a deterministic streamed reply from the fake provider for testing';
const WORD_COUNT = 12;
const CONVO_URL = /\/c\/[0-9a-fA-F-]{36}/;
// timeout = WORD_COUNT * delayMs + STREAM_MARGIN. The margin must cover time-to-FIRST-chunk, which is 1-8 s and worst on the
// first message of a cold worker. Timing is still judged by the first->last comparison in S1, not by this timeout.
const STREAM_MARGIN = 20_000;
const words = (t) => t.trim().split(/\s+/).filter(Boolean).length;

const SIDEBAR_CONTROLS = [
    { name: 'Close sidebar', role: 'button', testId: 'close-sidebar-button', attrs: { 'aria-expanded': 'true', 'aria-keyshortcuts': 'Control+Shift+S' } },
    { name: 'New chat', role: 'link', testId: 'new-chat-button', href: '/c/new', attrs: { 'aria-keyshortcuts': 'Control+Shift+O' } },
    { name: 'Agent Marketplace', role: 'link', testId: 'nav-agents-marketplace-button', href: '/agents', optional: true },
    { name: 'Chat History', role: 'button', testId: 'nav-panel-conversations', attrs: { 'aria-pressed': 'true' } },
    { name: 'Agent Builder', role: 'button', testId: 'nav-panel-agents', attrs: { 'aria-pressed': 'false' } },
    { name: 'Skills', role: 'button', testId: 'nav-panel-skills', attrs: { 'aria-pressed': 'false' } },
    { name: 'Prompts', role: 'button', testId: 'nav-panel-prompts', attrs: { 'aria-pressed': 'false' } },
    { name: 'Memories', role: 'button', testId: 'nav-panel-memories', attrs: { 'aria-pressed': 'false' } },
    { name: 'Bookmarks', role: 'button', testId: 'nav-panel-bookmarks', attrs: { 'aria-pressed': 'false' } },
    { name: 'Parameters', role: 'button', testId: 'nav-panel-parameters', attrs: { 'aria-pressed': 'false' } },
    { name: 'MCP Settings', role: 'button', testId: 'nav-panel-mcp-builder', attrs: { 'aria-pressed': 'false' }, optional: true }, { name: 'Account Settings', role: 'button', testId: 'nav-user', attrs: { 'aria-expanded': 'false', 'aria-haspopup': 'menu' } },
];

class ChatPage {
    // version = testInfo.project.name ('v0.8.3' | 'rc1' | 'v0.8.9' | 'v0.8.4').
    // Locator differences are resolved HERE, once. Specs never branch on locators.
    constructor(page, version) {
        this.page = page;
        this.version = version;
        this.isLegacy = LEGACY_VERSIONS.includes(version);
        this.l = getLocators(page, version);
        this.selectors = {
            modelSelectMenu: page.getByTestId('model-selector-button'),
            modelOption: page.locator('[id="endpoint-Fake-menu"]'),
            model: page.locator('[role="option"]', { hasText: 'fake-stream' }),
            existingFirstChat: page.getByTestId('convo-item').first(),
            newChatButton: page.getByTestId('new-chat-button'),
        };
    }

    async assertGeneratingThenUnreadThenRead(delayMs, version) {
        const l = getLocators(this.page, version);
        const streamTimeout = 12 * delayMs + 5_000;

        await l.textInput().fill('unread test');
        await l.sendButton().click();
        await expect(this.page).toHaveURL(/\/c\/[\w-]+/);
        const convoId = this.page.url().match(/\/c\/([\w-]+)/)[1];

        const rowButton = this.page
            .locator(`[data-conversation-id="${convoId}"]`)
            .locator('[data-conversation-link]');

        // 1. streaming: Generating, not Unread
        await expect(rowButton).toHaveAttribute('aria-label', /Generating/);
        await expect(rowButton).not.toHaveAttribute('aria-label', /Unread/);

        // 2. leave via SPA link; it must still be Generating (stream is in the background)
        await this.page.getByRole('link', { name: 'New chat', exact: true }).click();
        await expect(rowButton).toHaveAttribute('aria-label', /Generating/);
        await expect(rowButton).not.toHaveAttribute('aria-label', /Unread/);

        // 3. stream completes while away: Generating is replaced by Unread
        await expect(rowButton).toHaveAttribute('aria-label', /, Unread$/, { timeout: streamTimeout });
        await expect(rowButton).not.toHaveAttribute('aria-label', /Generating/);

        // 4. opening the chat marks it read
        await rowButton.click();
        await expect(rowButton).not.toHaveAttribute('aria-label', /Unread|Generating/);
        await expect(rowButton).toHaveAttribute('aria-label', /conversation$/);
    }

    async goOffline(version) {
        const ctx = this.page.context();   // declared outside try
        await ctx.setOffline(true);
        try {
            await this.send();
            // await this.page.waitForTimeout(5000);
            if (version === 'v0.8.9') await this.page.getByText(`You're offline. Check your connection and try again.`).waitFor({ state: 'visible', timeout: 15_000 });
            else await this.page.getByText('Error connecting to server, try refreshing the page.').waitFor({ state: 'visible', timeout: 15_000 });
        } finally {
            await ctx.setOffline(false);   // always restored, even if an assertion throws
        }
    }

    async responseCompletionWait(delayMs) {
        await expect(this.aiBody()).toHaveText(FULL_TEXT, { timeout: 12 * delayMs + STREAM_MARGIN });
    }

    async pollingFinishedChatVisibility(delayMs) {
        await expect(this.selectors.existingFirstChat).toBeVisible({ timeout: 12 * delayMs + STREAM_MARGIN });
        await this.selectors.existingFirstChat.click();
        await expect(this.page).toHaveURL(CONVO_URL);
        await expect(this.aiBody()).toHaveText(FULL_TEXT, { timeout: 12 * delayMs + STREAM_MARGIN });
        return this.page.url();
    }

    // all assistant turns on a page (default: this.page)
    turns(page = this.page) {
        return page.locator('.agent-turn');
    }

    // LAST assistant message body on a page. Lazy: re-resolves on every use.
    aiBodyOn(page) {
        return this.isLegacy
            ? page.locator('.agent-turn').last().locator('p')
            : page.locator('.agent-turn').getByTestId('message-body').last();
    }

    aiBody() {
        return this.aiBodyOn(this.page);
    }

    async send(text = 'This is input') {
        await this.l.textInput().fill(text);
        await this.l.sendButton().click();
    }

    async snapshot() {
        let bodies, versionButton;
        if (this.isLegacy) {
            bodies = this.page.locator('.agent-turn').locator('p');
            versionButton = await this.page.locator('[aria-label="Select a model"]').innerText();   // 'Change Version' is the artifact button, not the model picker
        }
        else {
            bodies = this.page.getByTestId('message-body');
            versionButton = await this.l.modelPicker().innerText();
        }
        const u = new URL(this.page.url());
        return {
            path: u.pathname,
            messageCount: await bodies.count(),
            messages: (await bodies.allInnerTexts()).map((t) => t.trim()),
            model: versionButton.trim(),
        };
    }

    async assertSidebarAccessibility({ navigation = false } = {}) {
        const sidebar = this.page.locator('aside');
        await expect(sidebar).toBeVisible();

        // 1. names, roles, hrefs, states
        const labels = await this.page.locator('aside [aria-label]').evaluateAll(
            (els) => els.map((e) => `${e.tagName} | ${e.getAttribute('aria-label')} | ${e.getAttribute('href')}`)
        );
        console.log(this.page.url(), '\n' + labels.join('\n'));

        for (const c of SIDEBAR_CONTROLS) {
            await test.step(`sidebar: ${c.name}`, async () => {
                const el = sidebar.getByRole(c.role, { name: c.name, exact: true });
                if (c.optional && (await el.count()) === 0) return;
                await expect(el).toBeVisible();
                await expect(el).toHaveAttribute('data-testid', c.testId);
                if (c.href) await expect(el).toHaveAttribute('href', c.href);
                for (const [attr, value] of Object.entries(c.attrs ?? {})) {
                    await expect(el).toHaveAttribute(attr, value);
                }
            });
        }
        const expectedPanels = SIDEBAR_CONTROLS.filter(
            (c) => c.testId.startsWith('nav-panel-')
        );

        // 2. exactly one panel button is pressed
        const rendered = await sidebar.locator('[data-testid^="nav-panel-"]').count();
        expect(rendered).toBeGreaterThanOrEqual(expectedPanels.filter((c) => !c.optional).length);
        expect(rendered).toBeLessThanOrEqual(expectedPanels.length);

        // 3. optional: behavior matches the labels
        // if (navigation) {
        //     await test.step('sidebar: navigation', async () => {
        //         await sidebar.getByRole('link', { name: 'Agent Marketplace', exact: true }).click();
        //         await expect(this.page).toHaveURL(/\/agents/);
        //
        //         await this.page.keyboard.press('Control+Shift+O');
        //         await expect(this.page).toHaveURL(/\/c\/new/);
        //     });
        // }
    }

    async postReloadMessageRetention(project) {
        await expect(this.page).toHaveURL(CONVO_URL, { timeout: 15_000 });
        const before = await this.snapshot();
        await this.page.reload();
        if(project === 'v0.8.3') await this.openFirstChat();
        await expect.poll(() => this.snapshot(), { timeout: 20_000 }).toEqual(before);
        await expect(this.l.stopButton()).toBeHidden();
        await expect(this.l.sendButton()).toBeVisible();
        return await this.snapshot();
    }

    async domElementAssertionAfterRefresh(delayMs) {
        await this.send();
        await expect(this.aiBody()).toHaveText(FULL_TEXT, { timeout: WORD_COUNT * delayMs + STREAM_MARGIN }); // stream finished first
        // legacy only navigates /c/new -> /c/<id> after the stream ends; snapshotting earlier captures path /c/new and a reload then lands on a blank page
        await expect(this.page).toHaveURL(CONVO_URL, { timeout: 15_000 });
        const before = await this.snapshot();

        await this.page.reload();

        await expect.poll(() => this.snapshot(), { timeout: 10_000 }).toEqual(before);
        await expect(this.l.stopButton()).toBeHidden();
        await expect(this.l.sendButton()).toBeVisible();
    }

    // S5-companion. Chromium's offline emulation (CDP; same as the DevTools "Offline" dropdown) fails NEW requests only:
    // a stream that is already open keeps flowing (observed manually on v0.8.3). So the expectation is the opposite of
    // "UI freezes": the reply still completes while offline. A REAL connection loss is S6 (TCP proxy).
    async offlineMidStream(delayMs) {
        await this.send();
        await this.aiBody().waitFor({ state: 'visible' });   // fresh chat: no older turn to confuse .last()
        await expect(this.l.stopButton()).toBeVisible();
        await this.page.waitForTimeout(1500);
        const before = (await this.aiBody().innerText()).trim();
        expect(before, 'stream already finished before going offline').not.toBe(FULL_TEXT);

        const ctx = this.page.context();
        await ctx.setOffline(true);
        try {
            expect(await this.page.evaluate(() => navigator.onLine)).toBe(false);
            await expect(this.aiBody()).toHaveText(FULL_TEXT, { timeout: WORD_COUNT * delayMs + STREAM_MARGIN });
        } finally {
            await ctx.setOffline(false);   // sharedPage is worker-wide: never leave it offline for the next test
        }
    }

    // Creates a finished chat (one full exchange). Call with a LOW provider delay.
    async seedChat(delayMs) {
        await this.send('seed message');
        await expect(this.aiBody()).toHaveText(FULL_TEXT, { timeout: WORD_COUNT * delayMs + STREAM_MARGIN });
        await expect(this.l.stopButton()).toBeHidden();
    }

    async openFirstChat() {
        await this.selectors.existingFirstChat.waitFor({ state: 'visible' });
        await this.selectors.existingFirstChat.click();
        await expect(this.page).toHaveURL(CONVO_URL);   // a real conversation id, not /c/new
        await expect(this.turns()).not.toHaveCount(0);
    }

    // S4a: open an existing chat, send, reload mid-stream, assert resume
    async continueExistingChat(delayMs) {
        await this.openFirstChat();
        const { turns } = await this.sendAndReloadMidStream();
        await this.assertResumesFromPrefix(turns, delayMs);
    }

    assertPostCutText({ before, afterCut }) {
        expect(FULL_TEXT.startsWith(afterCut), `post-cut text is not a valid prefix: "${afterCut}"`).toBe(true);
        expect(afterCut.length, 'stream did not continue after the cut').toBeGreaterThan(before.length);
    }

    // Actions only, no version-specific expectations. Works for first message and existing chat.
    async sendAndReloadMidStream() {
        return this.reloadMidStream(await this.sendMidStream());
    }

    // Sends and returns ~3 s into the stream, still streaming.
    async sendMidStream() {
        const turnsBefore = await this.turns().count();
        await this.send();
        await expect.poll(() => this.turns().count()).toBeGreaterThan(turnsBefore);   // the NEW turn exists
        await this.aiBody().waitFor({ state: 'visible' });
        await this.page.waitForTimeout(3000);

        const turns = await this.turns().count();            // turn count at the moment of reload
        const before = (await this.aiBody().innerText()).trim();
        expect(FULL_TEXT.startsWith(before), `pre-reload text is not a valid prefix: "${before}"`).toBe(true);
        expect(before, 'stream already finished at reload: provider delay was overwritten or the run is not isolated').not.toBe(FULL_TEXT);
        return { turns, before, turnsBefore };
    }

    async reloadMidStream({ turns, before, turnsBefore }) {
        await this.page.reload();
        if (this.isLegacy && turnsBefore === 0) {          // FIRST message on legacy: reload lands on a blank /c/new
            await expect(this.turns()).toHaveCount(0);
            await expect(this.l.textInput()).toBeVisible();
            turns = await this.turns().count();
            console.log(`Turns in legacy versions are: ${turns}`);
            return { turns, before };
        }
        return { turns, before };
    }

    // S6: sever the browser<->stack TCP connection while the stream is open. No reload here.
    // What the CLIENT does after the cut differs per version and is not yet known, so it is logged, not asserted.
    async cutMidStream(proxy, delayMs) {
        const mid = await this.sendMidStream();
        const dropped = proxy.dropAll();
        expect(dropped, 'proxy had no live connection: the browser is not going through the proxy').toBeGreaterThan(0);
        await this.page.waitForTimeout(delayMs * 3);
        const afterCut = await this.aiBody().innerText({ timeout: 2_000 }).then((t) => t.trim(), () => '(no message body)');
        const stopVisible = await this.l.stopButton().isVisible();
        console.log(`S6 [${this.version}] dropped=${dropped} before="${mid.before}" afterCut="${afterCut}" stopButtonVisible=${stopVisible}`);
        return { ...mid, dropped, afterCut };
    }

    // Expectation for versions that RESUME the stream after reload
    async assertResumesFromPrefix(turns, delayMs) {
        await expect(this.turns()).toHaveCount(turns);       // history + the resumed turn are back; .last() is the streaming one

        const samples = [];
        await expect(async () => {
            const t = (await this.aiBody().innerText()).trim();
            if (samples.at(-1) !== t) samples.push(t);
            expect(t).toBe(FULL_TEXT);
        }).toPass({ intervals: [100], timeout: WORD_COUNT * delayMs + STREAM_MARGIN });

        // every post-reload state is a valid prefix of the final text
        for (const s of samples) expect(FULL_TEXT.startsWith(s), `bad state: "${s}"`).toBe(true);

        // monotonic: text never shrinks or rewrites mid-stream
        for (let i = 1; i < samples.length; i++) {
            expect(samples[i].length).toBeGreaterThan(samples[i - 1].length);
        }
    }

    async assertFinalTextAfterReload(turns, delayMs) {
        await expect(this.turns()).toHaveCount(turns);
        await expect(this.aiBody()).toHaveText(FULL_TEXT, { timeout: WORD_COUNT * delayMs + STREAM_MARGIN });
    }

    // Precondition: page is already on an EXISTING chat (/c/<id>), so tab B can open the same conversation by URL.
    async multiTabTextAssertions(delayMs) {
        const turnsBefore = await this.turns().count();
        await this.send();
        await expect.poll(() => this.turns().count()).toBeGreaterThan(turnsBefore);
        await this.aiBody().waitFor({ state: 'visible' });
        await expect(this.page).toHaveURL(CONVO_URL);
        const t0 = Date.now();

        await this.page.waitForTimeout(4000);
        const turnsA = await this.turns().count();
        const pageB = await openSecondTab(this.page.context(), this.page.url());
        try {
            console.log(`Tab B opened after ${Date.now() - t0}ms`);   // expect ~4000-4200
            await expect(this.turns(pageB)).toHaveCount(turnsA);      // tab B has the streaming turn, not just history

            const bodyA = this.aiBody();
            const bodyB = this.aiBodyOn(pageB);
            const streamTimeout = WORD_COUNT * delayMs + STREAM_MARGIN;

            // 1. Mid-stream: snapshot both at the same instant
            const [a, b] = await Promise.all([bodyA.innerText(), bodyB.innerText()]);
            console.log(`Partial text for A is ${a} and for B is ${b}`);
            expect(words(a), 'stream already finished when tab B opened: snapshot proves nothing').toBeLessThan(WORD_COUNT);
            expect(Math.abs(words(a) - words(b))).toBeLessThanOrEqual(2);
            expect(FULL_TEXT.startsWith(a.trim()), `A partial: "${a}"`).toBe(true);
            expect(FULL_TEXT.startsWith(b.trim()), `B partial: "${b}"`).toBe(true);

            // 2. Final: wait for the full text in both tabs
            await Promise.all([
                expect(bodyA).toHaveText(FULL_TEXT, { timeout: streamTimeout }),
                expect(bodyB).toHaveText(FULL_TEXT, { timeout: streamTimeout }),
            ]);
        } finally {
            await pageB.close();
        }
    }

    async midStopGrowthAssertions(delayMs) {
        await this.send();
        await this.aiBody().waitFor({ state: 'visible' });
        await expect(this.l.stopButton()).toBeVisible();
        const t0 = Date.now();
        await this.page.waitForTimeout(3000);
        await this.l.stopButton().click();

        console.log(`Clicked after ${Date.now() - t0}ms`);   // expect ~3000-3100
        await expect(this.l.stopButton()).toBeHidden();
        const frozen = await this.aiBody().innerText();       // snapshot after the stop settles

        await this.page.waitForTimeout(delayMs * 3);          // longer than 2 chunk intervals
        expect(await this.aiBody().innerText()).toBe(frozen); // nothing new arrived
    }

    async assertingTextLengthViaPolling(delayMs) {
        const seen = [];                                   // { len, text, t }

        await this.send();
        const start = Date.now();                          // start AFTER the click

        const aiBody = this.aiBody();
        await aiBody.waitFor({ state: 'visible' });
        await expect(this.l.stopButton()).toBeVisible();
        await expect(this.l.sendButton()).toBeHidden();

        await expect(async () => {
            const text = (await aiBody.innerText()).trim();
            console.log(`Text is ${text}`);
            if (seen.at(-1)?.text !== text) {
                seen.push({ len: text.length, text, t: Date.now() - start });
            }
            expect(text).toBe(FULL_TEXT);
        }).toPass({ intervals: [100], timeout: WORD_COUNT * delayMs + STREAM_MARGIN });

        console.log(seen.map((s, i) => `${i}: ${words(s.text)}w @ ${s.t}ms`).join('\n'));

        // 1. strictly growing
        for (let i = 1; i < seen.length; i++) {
            expect(seen[i].len, `step ${i}`).toBeGreaterThan(seen[i - 1].len);
        }

        // 2. gradual, not dumped at once
        expect(seen.length).toBeGreaterThan(2);

        // 3. total elapsed time matches the provider delay
        const first = seen[0], last = seen.at(-1);
        const expectedMs = (words(last.text) - words(first.text)) * delayMs;
        const actualMs = last.t - first.t;
        expect(actualMs).toBeGreaterThan(expectedMs * 0.7);
        expect(actualMs).toBeLessThan(expectedMs * 1.5 + 500);

        await expect(this.l.stopButton()).toBeHidden();
        await expect(this.l.sendButton()).toBeVisible();
    }

    async modelSelect() {
        if (this.isLegacy) await this.page.locator('[aria-label="Select a model"]').click();
        else await this.selectors.modelSelectMenu.click();
        await this.selectors.modelOption.waitFor({ state: 'visible' });
        await this.selectors.modelOption.hover();
        await this.selectors.model.waitFor({ state: 'visible' });
        await this.selectors.model.click();
        await this.selectors.modelOption.waitFor({ state: 'hidden' });
    }
}
module.exports = ChatPage;
