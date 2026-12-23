const net = require('net');

// Plain TCP forwarder: 127.0.0.1:<free port> -> 127.0.0.1:<targetPort>. No deps, no HTTP awareness.
// Used by S6: the browser talks to the proxy, so dropAll() severs the REAL socket mid-stream
// (Playwright/CDP "offline" cannot do that: it only fails new requests).
function startProxy(targetPort) {
    return new Promise((resolve, reject) => {
        const clients = new Set();     // browser-side sockets
        const upstreams = new Set();   // stack-side sockets

        const server = net.createServer((client) => {
            const upstream = net.connect(targetPort, '127.0.0.1');
            clients.add(client);
            upstreams.add(upstream);
            client.on('error', () => { });
            upstream.on('error', () => { });
            client.on('close', () => { clients.delete(client); upstream.destroy(); });
            upstream.on('close', () => { upstreams.delete(upstream); client.destroy(); });
            client.pipe(upstream);
            upstream.pipe(client);
        });
        server.on('error', reject);

        server.listen(0, '127.0.0.1', () => {
            resolve({
                port: server.address().port,
                // Kills every live connection. New connections are still accepted (recovery path).
                // Returns how many browser-side connections were killed.
                dropAll() {
                    const n = clients.size;
                    for (const s of [...clients, ...upstreams]) s.destroy();
                    return n;
                },
                close() {
                    for (const s of [...clients, ...upstreams]) s.destroy();
                    return new Promise((r) => server.close(() => r()));
                },
            });
        });
    });
}

module.exports = { startProxy };
