# Exploratory testing playbook (one page)

Method used for the facts probes and the guardrail rates. Product-independent.

## Flow

```
charter -> probe -> evidence -> tagged note -> decision
  ^                                               |
  +------------- new charter if unresolved -------+
```

| Step | Do | Output |
|---|---|---|
| 1. Charter | One question, one version, one time box. Write the pass criterion **before** the first probe. | 2 lines: "Explore X on version V to learn Y. Done when Z." |
| 2. Probe | Smallest action that answers the question. Inert payloads only, lab only, pinned versions, one variable per probe. | One probe = one note line. |
| 3. Evidence | Capture what proves it: console line, network entry, DOM text, provider log, count (n valid, M errors). Large output goes to a file, never a paste. Strip secrets (`cookie:` lines). | File path + exact value. |
| 4. Tagged note | Every line carries one tag (below). Counts are recounted from the raw table, never from memory. | `notes\<topic>-facts.md` |
| 5. Decision | Pick one: automate it, drop it, escalate it, or re-charter. Say what the evidence does **not** show. | One line in the note. |

## Tags

| Tag | Meaning | Example |
|---|---|---|
| `[observed]` | I saw it in a run I can name (version, n). | "v0.8.3 doubles the last 2 to 3 words on resume, 5 of 5." |
| `[source]` | Read in code or commit at a tag. | "Fix is `7bc793b18`." |
| `[inferred]` | Follows from observed or source, not measured. | "Cause is the buffer replay; cannot be separated from the client fix." |
| `[not verified]` | Plausible, no probe or source read. | "v0.8.4 stop button not run." |
| `[blocked]` | Probe could not run; **not a negative result**. | "Preview relay failed three times; rendering unverified either way." |
| `INFRA` | Environment or external dependency failed. Neither pass nor product verdict; retry. | Login rate limit, Ollama down, package service 403. |

## Rules that earned their place

1. **Blank is absence of evidence.** A harmless verdict needs a positive control (sentinel visible, safe-link works) plus the probe or its observed removal.
2. **Check the capture is of the run you asked for** (first-message vs existing chat; Code tab vs Preview).
3. **Errors are not passes and not fails.** Read `N valid, M errors` after every run; a cell can be 0/0.
4. **Fix the pass criterion before the data.** "Not conclusive" never means "useless" or "safe": quote the upper bound.
5. **Before/after across versions is not a bisect** when many files differ. Say so.
6. **Start dependencies first** (Ollama, proxy, stacks) and stop on the first `INFRA` rather than building more harness for something that is down.
7. **New chat per probe** when history is sent to the model.
8. **Never state product behaviour from memory.** Probe it or read the source at the tag; otherwise `[not verified]`.
9. **Fail-before / pass-after (mutation check):** a test that cannot fail on the known-bad version proves nothing.
10. **Claim the testing, not a discovery.** Keep unverified security observations out of public material.

## Note template (copy per charter)

```
Charter: <question> | version <V> | time box <t>
Pass criterion (written before probing): <...>
- [observed] <fact> (run: <n>, file: <path>)
- [source]   <fact> (tag/commit: <...>)
- [inferred] <fact> (from: <lines above>)
- [blocked]  <probe> (why: <...>)
Decision: <automate | drop | escalate | re-charter>
Does not show: <limits: one model, n, versions, interactions>
```
