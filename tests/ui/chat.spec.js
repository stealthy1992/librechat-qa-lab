const { test, expect } = require('./fixtures/auth');
const ChatPage = require('../../page-objects/ChatPage');
const { startProxy } = require('./helpers/tcp-proxy');
const { attachConsoleCollector, classify } = require('./helpers/console-contract');
const { deleteCurrentChat } = require('./helpers/cleanup');

const CONVO_URL = /\/c\/[0-9a-f-]{36}/;

test.describe('chat streaming, reload and multi-tab behaviour', () => {
    let chatPage;

    const PROVIDER = 'http://localhost:4000';

    const setDelay = (request, delayMs) =>
        request.post(`${PROVIDER}/__config`, { data: { delayMs } });

    const resetStats = (request) =>
        request.post(`${PROVIDER}/_stats/reset`);

    // DELETE /api/convos takes { arg: { conversationId } } in the body —
    // confirmed against current upstream source 2026-12-07; it is NOT
    // /api/convos/:conversationId. Uses sharedPage's own request context
    // so it carries that session's live cookies, not a stale snapshot.
    // const deleteCurrentChat = async (page) => {
    //     console.log(`Spec file URL is ${page.url()}`);
    //     const match = page.url().match(/\/c\/([0-9a-fA-F-]{36})/);
    //     if (!match) return; // still on /c/new — nothing was ever created
    //     const conversationId = match[1];
    //     const res = await page.request.post('/api/auth/refresh');   // shares the page's cookies
    //     expect(res.ok()).toBeTruthy();
    //     const { token } = await res.json();
    //     const deleteRes = await page.context().request.delete('/api/convos', {
    //         headers: { Authorization: `Bearer ${token}` },
    //         data: { arg: { conversationId } },
    //     });

    //     // expect(await res.ok()).toBe(true);
    //     console.log('delete status is: ', await deleteRes.status());

    //     const check = await page.context().request.get(`/api/convos/${conversationId}`, {
    //         headers: { Authorization: `Bearer ${token}` },
    //     });
    //     expect(check.status()).toBe(404);

    // };

    test.beforeEach(async ({ sharedPage }, testInfo) => {
        // the stack under test = the Playwright project. Never hardcode it.
        chatPage = new ChatPage(sharedPage, testInfo.project.name);
        await sharedPage.goto('/');
        await chatPage.modelSelect();
    });

    test.afterEach(async ({ sharedPage, request }) => {
        await deleteCurrentChat(sharedPage);
        await setDelay(request, 300);
    });

    test('S1: Polling & Text Length Assertions', async ({ request }) => {
        await setDelay(request, 300);
        await chatPage.assertingTextLengthViaPolling(300);
    });

    test('S2: Mid-stop text assertions and resumption check', async ({ request }) => {
        await setDelay(request, 1500);
        await chatPage.midStopGrowthAssertions(1500);
    });

    test('S3: Multi-tab text consistency assertion', async ({ request }) => {
        // tab B opens the chat by URL, so the chat must already have a real id
        await setDelay(request, 100);
        await chatPage.seedChat(100);
        await chatPage.openFirstChat();
        await setDelay(request, 1500);
        await chatPage.multiTabTextAssertions(1500);
    });

    test('S4a: reload mid-stream, existing chat', async ({ request }, testInfo) => {
        test.fail(testInfo.project.name === 'v0.8.3', 'doubled words, upstream #12225');
        await setDelay(request, 100);
        await chatPage.seedChat(100);          // afterEach deletes every chat, so create the "existing" one here
        await setDelay(request, 1500);
        await chatPage.continueExistingChat(1500);
    });

    test('S4b: reload mid-stream, first message', async ({ request, sharedPage }, testInfo) => {
        await setDelay(request, 1500);
        const { turns } = await chatPage.sendAndReloadMidStream();
        console.log(`Turns count returned in spec is ${turns}`);
        if (testInfo.project.name === 'v0.8.9') {
            await expect(sharedPage).toHaveURL(CONVO_URL);
            await chatPage.assertResumesFromPrefix(turns, 1500);
        } else {
            // v0.8.3 / rc1 / v0.8.4 all verified: blank /c/new after reload, finished chat shows up in the sidebar.
            await expect(sharedPage).toHaveURL(/\/c\/new/);
            expect(turns).toBe(0);
            const convoURL = await chatPage.pollingFinishedChatVisibility(1500);
            console.log(`URL is ${convoURL}`);
        }
    });

    test('S5: go offline BEFORE sending', async ({ request }, testInfo) => {
        // test.fixme(testInfo.project.name === 'v0.8.9', 'v0.8.9 never shows the legacy "Error connecting to server" text: capture its offline UI first');
        await resetStats(request);
        await setDelay(request, 300);
        await chatPage.goOffline(testInfo.project.name);
        const offlineRes = await request.get(`${PROVIDER}/_stats`);
        const offlineBody = await offlineRes.json();
        expect(offlineBody.completions).toBe(0);
        await chatPage.send();
        await chatPage.responseCompletionWait(300);
        const onlineRes = await request.get(`${PROVIDER}/_stats`);
        const onlineBody = await onlineRes.json();
        expect(onlineBody.completions).toBe(1);
    });

    test('S5-companion: offline mid-stream does not cut an open stream', async ({ request }) => {
        // Chromium offline emulation only fails NEW requests; the open stream finishes. Same on every version (to be confirmed on v0.8.9).
        await setDelay(request, 1000);
        await chatPage.offlineMidStream(1000);
    });

    test('S6: TCP proxy drops the connection mid-stream', async ({ request, sharedPage }, testInfo) => {
        const targetPort = Number(new URL(testInfo.project.use.baseURL).port);
        await resetStats(request);
        await setDelay(request, 1500);

        const proxy = await startProxy(targetPort);
        try {
            // new ORIGIN (other port), same cookie jar (cookies ignore ports): the browser must be logged in here too
            await sharedPage.goto(`http://localhost:${proxy.port}/c/new`);
            await expect(chatPage.l.textInput(), 'not logged in on the proxy origin (redirected to /login?)').toBeVisible({ timeout: 15_000 });
            await chatPage.modelSelect();

            const cut = await chatPage.cutMidStream(proxy, 1500);       // phase 1: sever the socket, log what the client does
            if (testInfo.project.name !== 'v0.8.3') chatPage.assertPostCutText(cut);
            const { turns } = await chatPage.reloadMidStream(cut);      // phase 2: reload THROUGH the proxy (new connections work)

            if (testInfo.project.name === 'v0.8.9') {
                await expect(sharedPage).toHaveURL(CONVO_URL);
                await chatPage.assertFinalTextAfterReload(turns, 1500);
            } else {
                await expect(sharedPage).toHaveURL(/\/c\/new/);
                await chatPage.pollingFinishedChatVisibility(1500);
            }

            // server side: a dead browser connection must not abort generation upstream or trigger a second one
            const stats = await (await request.get(`${PROVIDER}/_stats`)).json();
            expect(stats.aborted, 'provider request was aborted when the browser connection died').toBe(0);
            expect(stats.completions).toBeGreaterThanOrEqual(1);   // >=, not ===: title generation may add a request
        } finally {
            await proxy.close();
        }
    });

    test('S7: DOM analysis after reload', async ({ request }) => {
        await setDelay(request, 200);
        await chatPage.domElementAssertionAfterRefresh(200);
    });

    test('S8: console contract with ignore list', async ({ request, sharedPage }, testInfo) => {
        await setDelay(request, 100);
        const collector = attachConsoleCollector(sharedPage);
        try {
            await chatPage.seedChat(100);                                       // chat flow: send + full reply
            await expect(sharedPage).toHaveURL(CONVO_URL, { timeout: 15_000 }); // legacy gets its id only after the stream ends
            await sharedPage.reload();                                          // load path produces its own console output
            await expect(chatPage.turns()).not.toHaveCount(0);
        } finally {
            collector.detach();   // sharedPage is worker-wide: listeners must not outlive the test
        }
        const { unexpected, ignored } = classify(collector.events);
        await testInfo.attach('console-contract.json', {
            body: JSON.stringify({ ignored, unexpected, all: collector.events }, null, 2),
            contentType: 'application/json',
        });
        console.log(`S8 [${testInfo.project.name}] events=${collector.events.length} ignored=${JSON.stringify(ignored)} unexpected=${unexpected.length}`);
        expect(unexpected, `unexpected browser noise:\n${JSON.stringify(unexpected, null, 2)}`).toEqual([]);
    });

    test('S9: v0.8.9-only sidebar aria-label check', async ({ }, testInfo) => {
        test.skip(testInfo.project.name !== 'v0.8.9', 'v0.8.9-only: legacy has no <aside> sidebar');
        await chatPage.assertSidebarAccessibility({ navigation: true });
        await chatPage.assertGeneratingThenUnreadThenRead(testInfo.project.name, 1000);
    });
});
