// CommonJS. Opens a second page in the SAME browser context (so it shares
// LibreChat's auth/session) at the given conversation URL, for S3 (second
// tab attaches to a live stream).

/**
 * @param {import('@playwright/test').BrowserContext} context
 * @param {string} url - the conversation URL from page A, e.g. page.url()
 * @returns {Promise<import('@playwright/test').Page>}
 */
async function openSecondTab(context, url) {
  const pageB = await context.newPage();
  await pageB.goto(url);
  return pageB;
}

module.exports = { openSecondTab };
