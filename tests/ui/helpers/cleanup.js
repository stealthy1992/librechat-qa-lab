const { expect } = require('@playwright/test');

async function deleteCurrentChat(page) {

    const match = page.url().match(/\/c\/([0-9a-fA-F-]{36})/);
    if (!match) return; // still on /c/new — nothing was ever created
    const conversationId = match[1];
    const res = await page.request.post('/api/auth/refresh', { maxRetries: 2 });   // shares the page's cookies; retries ECONNRESET only
    expect(res.ok()).toBeTruthy();
    const { token } = await res.json();
    const deleteRes = await page.context().request.delete('/api/convos', {
        headers: { Authorization: `Bearer ${token}` },
        data: { arg: { conversationId } },
    });

    const check = await page.context().request.get(`/api/convos/${conversationId}`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    expect(check.status()).toBe(404);
}

module.exports = { deleteCurrentChat };