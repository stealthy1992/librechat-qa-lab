// D:\librechat-qa\tests\ui\rag-retrieval-long.spec.js
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { test, expect } = require('./fixtures/auth');
const ChatPage = require('../../page-objects/ChatPage');
const { deleteCurrentChat } = require('./helpers/cleanup');
const { resetGuardAndVerify, selectGuardedModel, expectGuardStats } = require('./helpers/guard-proxy');
const { DUMP, parseDump, readDump, removeDump } = require('./helpers/rag-dump');
const questions = require('./data/rag-questions-long');

const DOC = path.resolve(process.cwd(), 'rag', 'store-policy-long.txt');
const SUMMARY = path.resolve(process.cwd(), 'notes', 'r3-summary.txt');
const EXPECTED_CHUNKS = 12; // one chunk per section, checked with the same splitter in the sandbox (default 1500/100)

// rows stored for one file id (needs Docker on the host; returns null when it cannot be read)
function storedRows(fileId) {
  if (!/^[0-9a-f-]{36}$/i.test(fileId || '')) return null;
  try {
    const out = execFileSync(
      'docker',
      ['exec', 'lc089-vectordb-1', 'psql', '-U', 'myuser', '-d', 'mydatabase', '-t', '-A', '-c',
        `select count(*) from langchain_pg_embedding where cmetadata->>'file_id' = '${fileId}';`],
      { encoding: 'utf8' },
    );
    return Number(out.trim());
  } catch (e) {
    return null;
  }
}

test.describe('RAG retrieval, 12-section policy (file search)', () => {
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

  test('R3: harder corpus, the right section is returned and ranks first', async ({ sharedPage }) => {
    test.setTimeout(300_000);
    let fileId = null;

    await test.step('attach with "Upload for File Search"', async () => {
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
      const body = await upload.json().catch(() => null); // field name not verified: file_id
      fileId = body && body.file_id ? body.file_id : null;

      await expect(sharedPage.getByText('store-policy-long.txt')).toBeVisible();
      await expect(sharedPage.getByText('File Search', { exact: true })).toBeVisible();
      await expect(chatPage.l.sendButton()).toBeEnabled();
    });

    await test.step('index is complete before any question (diagnostic, needs Docker)', async () => {
      const rows = storedRows(fileId);
      test.info().annotations.push({ type: 'stored-rows', description: `${rows} (file_id ${fileId})` });
      if (rows !== null) {
        await expect.poll(() => storedRows(fileId), { timeout: 30_000 }).toBe(EXPECTED_CHUNKS);
      }
    });

    const table = [];
    let firstHits = 0;
    let top4Hits = 0;
    for (const [i, [question, expected]] of questions.entries()) {
      await test.step(`R3 Q${i + 1}: ${question}`, async () => {
        removeDump();
        await chatPage.send(question);
        await expectGuardStats({ requests: i + 1, clean: i + 1 });
        await expect
          .poll(() => (fs.existsSync(DUMP) ? parseDump(readDump()).items.length : 0), { timeout: 15_000 })
          .toBeGreaterThan(0);

        const { items, codes, flat, inlined } = parseDump(readDump());
        const first = codes.length > 0 && codes[0].includes(expected);
        const inTop = flat.includes(expected);
        if (first) firstHits++;
        if (inTop) top4Hits++;
        table.push({ n: i + 1, expected, items: items.length, perChunk: codes.map((c) => c.join('+') || '(no code)'), first, inTop });

        expect.soft(inlined, 'whole document inlined: wrong upload path').toBe(false);
        expect.soft(items.length, `context items for: ${question}`).toBe(4);
        expect.soft(flat, `expected ${expected} for: ${question}`).toContain(expected);

        await expect(chatPage.turns()).toHaveCount(i + 1);
        await expect(chatPage.l.stopButton()).toBeHidden();
        await expect(chatPage.l.sendButton()).toBeVisible();
      });
    }

    const lines = [`R3 first: ${firstHits}/12, in top 4: ${top4Hits}/12`]
      .concat(table.map((r) => `Q${r.n} expected ${r.expected} | items ${r.items} | ${r.perChunk.join(' | ')} | first ${r.first} | inTop ${r.inTop}`));
    fs.writeFileSync(SUMMARY, lines.join('\n') + '\n');
    console.log(lines.join('\n'));

    expect.soft(top4Hits, 'expected section among the returned chunks').toBeGreaterThanOrEqual(10);
    expect.soft(firstHits, 'expected section ranked first').toBeGreaterThanOrEqual(7);
  });
});
