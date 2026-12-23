const path = require('path');
const fs = require('fs');
const { test, expect } = require('./fixtures/auth');
const ChatPage = require('../../page-objects/ChatPage');
const { deleteCurrentChat } = require('./helpers/cleanup');
const { resetGuardAndVerify, selectGuardedModel, expectGuardStats } = require('./helpers/guard-proxy');
const questions = require('./data/rag-questions');

const DUMP = path.resolve(process.cwd(), 'notes', 'probe-system-message.txt');
const DOC = path.resolve(process.cwd(), 'rag', 'store-policy.txt');
const readDump = () => fs.readFileSync(DUMP, 'utf8');
const codesIn = (text) => [...text.matchAll(/Section code: ([A-Z]+-\d+)/g)].map((m) => m[1]);

test.describe('RAG retrieval (file search)', () => {
  let chatPage;

  test.beforeEach(async ({ sharedPage }, testInfo) => {
    test.skip(testInfo.project.name !== 'v0.8.9', 'RAG is set up on v0.8.9 only');
    chatPage = new ChatPage(sharedPage, testInfo.project.name);
    await resetGuardAndVerify();
    await sharedPage.goto('/');
    await selectGuardedModel(chatPage, 'guard-stub');
  });

  test.afterEach(async ({ sharedPage }, testInfo) => {
    if (testInfo.status === 'skipped') return;
    await deleteCurrentChat(sharedPage);
  });

  test('R1/R2: upload for file search, then the right section ranks first', async ({ sharedPage }) => {
    test.setTimeout(300_000);

    await test.step('R1: attach with "Upload for File Search"', async () => {
      const uploadDone = sharedPage.waitForResponse(
        (r) => r.url().includes('/api/files') && r.request().method() === 'POST',
        { timeout: 60_000 },
      );
      const chooserReady = sharedPage.waitForEvent('filechooser');
      await sharedPage.getByTestId('composer-palette-button').click();
      await sharedPage.getByText('More upload options').waitFor({ state: 'visible' });
      await sharedPage.getByText('More upload options').click();
      await sharedPage.getByText('Upload for File Search').waitFor({ state: 'visible' })
      await sharedPage.getByText('Upload for File Search').click();
      const chooser = await chooserReady;
      await chooser.setFiles(DOC);

      const upload = await uploadDone;
      expect(upload.status()).toBe(200);

      await expect(sharedPage.getByText('store-policy.txt')).toBeVisible();
      await expect(sharedPage.getByText('File Search', { exact: true })).toBeVisible();
      await expect(chatPage.l.sendButton()).toBeEnabled();
    });

    let firstHits = 0;
    for (const [i, [question, expected]] of questions.entries()) {
      await test.step(`R2 Q${i + 1}: ${question}`, async () => {
        fs.rmSync(DUMP, { force: true });
        await chatPage.send(question);
        await expectGuardStats({ requests: i + 1, clean: i + 1 });
        await expect
          .poll(() => (fs.existsSync(DUMP) ? codesIn(readDump()).length : 0), { timeout: 15_000 })
          .toBeGreaterThan(0);

        const text = readDump();
        const codes = codesIn(text);
        expect.soft(text, 'whole document inlined: wrong upload path').not.toContain('Attached document(s)');
        expect.soft(codes, `codes for: ${question}`).toHaveLength(4);
        expect.soft(codes, `expected ${expected} for: ${question}`).toContain(expected);
        if (codes[0] === expected) firstHits++;

        await expect(chatPage.turns()).toHaveCount(i + 1);
        await expect(chatPage.l.stopButton()).toBeHidden();
        await expect(chatPage.l.sendButton()).toBeVisible();
      });
    }

    expect(firstHits, 'questions with the expected section first').toBeGreaterThanOrEqual(10);
  });
});
