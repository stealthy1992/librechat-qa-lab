// D:\librechat-qa-lab\tests\ui\fixtures\accounts.js
// One fixed account per LibreChat stack. Register each once (scripts/register-test-users.js),
// then only log in, which avoids LibreChat's registration rate limit.
// Passwords come from the environment: TEST_USER_PASSWORD, or a per-stack override.

function account(name, suffix, defaultEmail) {
  return {
    name,
    email: process.env[`TEST_USER_EMAIL_${suffix}`] || defaultEmail,
    get password() {
      const value = process.env[`TEST_USER_PASSWORD_${suffix}`] || process.env.TEST_USER_PASSWORD;
      if (!value) throw new Error(`Set TEST_USER_PASSWORD or TEST_USER_PASSWORD_${suffix}`);
      return value;
    },
  };
}

const ACCOUNTS = {
  'v0.8.3': account('QA Tester 083', '083', 'qa.v083@example.com'),
  rc1: account('QA Tester RC1', 'RC1', 'qa.rc1@example.com'),
  'v0.8.9': account('QA Tester 089', '089', 'qa.v089@example.com'),
  'v0.8.4': account('QA Tester 084', '084', 'qa.v084@example.com'),
};

function getAccount(projectName) {
  const found = ACCOUNTS[projectName];
  if (!found) {
    throw new Error(`No fixed test account for project "${projectName}" in tests/ui/fixtures/accounts.js`);
  }
  return found;
}

module.exports = { ACCOUNTS, getAccount };