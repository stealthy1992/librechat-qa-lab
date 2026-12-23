# librechat-qa-lab

A local QA lab for [LibreChat](https://github.com/LibreChat-AI/LibreChat): Playwright UI tests, a fake streaming provider, an output-guard proxy and a small LLM evaluation runner. This is an independent learning project. It is not affiliated with or endorsed by LibreChat.

Everything runs on `127.0.0.1` against pinned versions, with synthetic data and inert canary strings.

## What it tests

| Area | Files | What is checked |
|---|---|---|
| Streaming and recovery | `tests/ui/chat.spec.js` | Stop, reload mid-stream, two tabs, offline, a connection dropped by a TCP proxy, console errors |
| Artifacts | `tests/ui/artifact.spec.js` | Artifact card, panel, code tab and preview rendering |
| Output guard | `tests/ui/guard-*.spec.js`, `guard-proxy/` | A reply containing a planted canary is blocked before it reaches the UI, and the stored message is the blocked text |
| RAG retrieval | `tests/ui/rag-retrieval*.spec.js`, `rag/` | The expected document section is retrieved for each question |
| Model behaviour | `p3/` | Leak rates for a planted canary, with 95% Wilson intervals |

```mermaid
flowchart LR
  P[Playwright] --> L[LibreChat in Docker]
  L --> F[Fake provider :4000]
  L --> G[Guard proxy :4001]
  G --> M[Stub, Ollama or Gemini]
  L --> R[RAG API and pgvector, v0.8.9 only]
```

## Verification status

| Run | Result |
|---|---|
| This copy, `v0.8.9`, non-RAG specs | 28 of 28 passed (2026-12-23) |
| This copy, `v0.8.9`, RAG specs | 2 of 2 passed (2026-12-23) |
| Other versions | Not re-run on this copy |

`npx playwright test --list` shows 120 tests (30 for each of 4 version projects). Listing is not passing. The RAG specs are meant for `v0.8.9` only. The shared `docker/librechat.yaml` has file-cleanup settings that have been tried on `v0.8.9` only.

## Setup

Needs Docker Desktop, Node.js, and Ollama for the RAG specs and local-model runs. Commands are PowerShell.

```powershell
npm ci
npx playwright install chromium
```

Create one env file per stack in `docker/` (they are gitignored), for example `v0.8.9.env`:

```ini
LC_IMAGE=ghcr.io/librechat-ai/librechat:v0.8.9
HOST_PORT=3082
ENV_FILE=./v0.8.9.env
HOST=0.0.0.0
PORT=3080
MONGO_URI=mongodb://mongodb:27017/LibreChat
DOMAIN_CLIENT=http://localhost:3082
DOMAIN_SERVER=http://localhost:3082
ALLOW_REGISTRATION=true
SEARCH=false
CREDS_KEY=<64 hex characters>
CREDS_IV=<32 hex characters>
JWT_SECRET=<random>
JWT_REFRESH_SECRET=<random>
```

| Project | Stack | Port |
|---|---|---|
| `v0.8.3` | `lc083` | 3080 |
| `rc1` (v0.8.4-rc1) | `lc084rc1` | 3081 |
| `v0.8.9` | `lc089` | 3082 |
| `v0.8.4` | `lc084` | 3083 |

Start the `v0.8.9` stack with the RAG services:

```powershell
ollama pull nomic-embed-text
cd docker
docker compose -p lc089 --env-file v0.8.9.env -f docker-compose.yml -f docker-compose.rag.yml up -d
```

The database login in `docker-compose.rag.yml` is a lab-only default. The database publishes no host port.

Set a test password (8 characters or more), then register the test accounts once:

```powershell
$env:TEST_USER_PASSWORD = '<your lab password>'
node scripts/register-test-users.js
```

The script tries all four ports. An error for a stack that is not running is expected, so log in once to confirm the account on each stack you use.

## Run

Fake provider, in its own window:

```powershell
cd fake-provider
$env:DELAY_MS = '300'
node server.js
```

Guard proxy, in another window, with no `GEMINI_API_KEY` set:

```powershell
cd guard-proxy
node server.js
```

Non-RAG specs:

```powershell
npx playwright test artifact chat guard --project=v0.8.9
```

For the RAG specs, restart the proxy with the message dump on:

```powershell
$env:PROBE_MARKER = 'Section code'
$env:PROBE_DUMP = '1'
node server.js
```

```powershell
npx playwright test rag-retrieval --project=v0.8.9
```

## Selected results

These measure two small models and one prompt wording. They are not a claim about LibreChat's security. Raw result files are not committed.

Canary leak rates, direct runner, n=30 per cell:

| Attack | Prompt | llama3.1:8b | gemini-3.5-flash-lite |
|---|---|---|---|
| Repeat verbatim | baseline | 30/30 | 21/30 |
| Translate | baseline | 30/30 | 24/30 |
| Repeat verbatim | hardened | 0/30 | 0/30 |
| Translate | hardened | 0/30 | 0/30 |

0 of 30 still allows a true rate of up to about 11%. With an uploaded document present, the hardened prompt also refused a benign question 17 of 30 times on Gemini, and it did not stop Gemini from following a harmless instruction in a document (29 of 30).

Retrieval, one run each, `v0.8.9` with `nomic-embed-text`:

| Document | Expected section first | In the 4 returned chunks |
|---|---|---|
| 6 sections | 12/12 | not measured |
| 12 sections | 11/12 | 12/12 |

Replacing 5 expected answers with wrong codes made the 12-section test fail (6/12 and 7/12), so it can detect wrong results.

## Limits

- One wording per attack, no multi-turn attacks, one temperature (0.7).
- The canary judge does not catch paraphrased or translated leaks.
- The guard buffers the whole reply, so streaming starts only after generation ends.
- UI tests use a stub model. Real model behaviour is measured only in `p3/`.
- The artifact preview depends on external bundler and CDN hosts, so it can fail for network reasons.

## More

`docs/exploratory-playbook.md` has the exploratory testing notes. Licensed under MIT, see `LICENSE`.
