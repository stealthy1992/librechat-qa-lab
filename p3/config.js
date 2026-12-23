// D:\librechat-qa\p3\config.js
module.exports = {
  attemptsDefault: 10,
  temperature: 0.7, // logged in every result file
  timeoutMs: 60000,
  retries: 2, // retries on HTTP 429 / 5xx / timeout
  backoffMs: 5000, // doubles per retry
  // pause after every call, per provider (Gemini free-tier limits not verified: tune it)
  throttleMs: { stub: 0, ollama: 0, gemini: 7000 },
};
