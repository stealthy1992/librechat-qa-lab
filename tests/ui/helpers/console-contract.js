// S8: collect browser-side noise (console error/warning, page errors, failed requests, HTTP >= 400)
// and split it into IGNORED (known benign, handout risk 18) and UNEXPECTED (the contract).

function attachConsoleCollector(page) {
    const events = [];
    const handlers = {
        console: (msg) => {
            const type = msg.type();
            if (type !== 'error' && type !== 'warning') return;
            events.push({ kind: 'console', type, text: msg.text(), url: msg.location()?.url || '' });
        },
        pageerror: (err) => events.push({ kind: 'pageerror', text: err.message }),
        requestfailed: (req) =>
            events.push({ kind: 'requestfailed', url: req.url(), text: req.failure()?.errorText || '' }),
        response: (res) => {
            if (res.status() >= 400) events.push({ kind: 'response', url: res.url(), status: res.status() });
        },
    };
    for (const [event, fn] of Object.entries(handlers)) page.on(event, fn);
    return {
        events,
        // sharedPage lives for the whole worker: ALWAYS detach, or listeners pile up across tests
        detach() {
            for (const [event, fn] of Object.entries(handlers)) page.off(event, fn);
        },
    };
}

const text = (e) => `${e.text || ''}`;
const urlOf = (e) => `${e.url || ''}`;

// rules 1-7 = the handout's ignore list (risk 18). Rules 8 and 9 are additions (see comments).
function buildRules(events) {
    // "401 + refreshing token pair": a 401 is benign ONLY if the app logged a token refresh in the same run
    const refreshed = events.some((e) => e.kind === 'console' && /refreshing token/i.test(text(e)));
    return [
        { name: '1 extension ObjectMultiplex', match: (e) => /ObjectMultiplex/i.test(text(e)) },
        {
            name: '2 401 + refreshing token',
            match: (e) =>
                /refreshing token/i.test(text(e)) ||
                (refreshed && e.kind === 'response' && e.status === 401) ||
                (refreshed && e.kind === 'console' && /status of 401/.test(text(e))),
        },
        { name: '3 sandpack permissions policy (unload)', match: (e) => /Permissions policy violation: unload/i.test(text(e)) },
        { name: '4 tailwind CDN warning', match: (e) => /cdn\.tailwindcss\.com should not be used in production/i.test(text(e)) },
        { name: '5 sandpack runtime injection failed', match: (e) => /Runtime injection failed/i.test(text(e)) },
        {
            name: '6 cdn-cgi/rum 404',
            match: (e) => urlOf(e).includes('cdn-cgi/rum') && (e.status === 404 || /404/.test(text(e)) || e.kind === 'requestfailed'),
        },
        { name: '7 workbox non-precached-url', match: (e) => /non-precached-url/i.test(text(e)) },
        // 8 = NOT in the handout. A reload cancels in-flight requests by definition (net::ERR_ABORTED).
        // If you disagree, delete this rule: the contract gets stricter, nothing else changes.
        { name: '8 request cancelled by navigation (ERR_ABORTED)', match: (e) => e.kind === 'requestfailed' && /ERR_ABORTED/.test(text(e)) },
        // 9 = NOT in the handout. Seen on all four stacks (run 2026-12-10): the app asks for a screen Wake Lock while streaming and
        // Playwright's browser denies the permission. An artefact of the test browser, not an app defect.
        { name: '9 WakeLock denied by the test browser', match: (e) => e.kind === 'console' && /\[WakeLock\] request failed NotAllowedError/.test(text(e)) },
    ];
}

function classify(events) {
    const rules = buildRules(events);
    const ignored = {};
    const unexpected = [];
    for (const e of events) {
        const rule = rules.find((r) => r.match(e));
        if (rule) ignored[rule.name] = (ignored[rule.name] || 0) + 1;
        else unexpected.push(e);
    }
    return { unexpected, ignored };
}

module.exports = { attachConsoleCollector, classify };
