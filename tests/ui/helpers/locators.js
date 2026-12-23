// CommonJS. One place for every selector that differs by LibreChat
// version (section 9a/9b, risk 8), so a rename upstream is a one-line
// fix here instead of an edit in every spec.
//
// Usage:
//   const { getLocators } = require('../helpers/locators');
//   const L = getLocators(page, testInfo.project.name);
//   await L.textInput().fill('hi');
//   await L.sendButton().click();

function getLocators(page, projectName) {
  const isV089 = projectName === 'v0.8.9';

  return {
    // ---- shared across all four versions (section 9a) ----
    textInput: () => page.getByTestId('text-input'),
    sendButton: () => page.getByTestId('send-button'),
    stopButton: () =>
      isV089
        ? page.getByTestId('stop-generation-button')
        : page.getByLabel('Stop generating'),
    modelPicker: () => page.getByLabel('Select a model'),
    convoItem: () => page.getByTestId('convo-item'),

    // version-specific "new chat" button (section 9a renames)
    newChatButton: () =>
      isV089
        ? page.getByTestId('new-chat-button')
        : page.getByTestId('nav-new-chat-button'),
    newChatButtonMobile: () =>
      isV089
        ? page.getByTestId('header-new-chat-button')
        : page.getByTestId('mobile-header-new-chat-button'),

    // v0.8.9-only controls (section 9a)
    streamElapsed: () => page.getByTestId('stream-elapsed'),
    tokenUsage: () => page.getByTestId('token-usage'),

    // ---- artifact panel (section 9b) ----
    artifactCard: (nameRe = /Hello/) =>
      page.getByRole('button', { name: nameRe }).last(),
    artifactsPanel: () => page.getByTestId('artifacts-panel'), // v0.8.9 only
    codeTab: () => page.locator('button', { hasText: 'Code' }),
    previewTab: () => page.getByRole('radio', { name: 'Preview' }),
    refreshButton: () => page.locator('button[aria-label="Refresh"]'),
    downloadButton: () => page.locator('button[aria-label="Download Artifact"]'),
    closePanelButton: () => page.locator('button[aria-label="Close"]'),
    changeVersionButton: () => page.getByLabel('Change Version'), // all four versions, only after a repeated identifier (count=1 on each, 2026-12-17; existence only, visibility not asserted)


    // Preview iframe — never hardcode the host, it changes per session/attempt.
    previewFrame: () => page.frameLocator('iframe[title="Sandpack Preview"]'),
    // Common render target inside the frame (section 9b): .markdown-body
    renderTarget: () => getLocators(page, projectName).previewFrame().locator('.markdown-body'),
  };
}

module.exports = { getLocators };
