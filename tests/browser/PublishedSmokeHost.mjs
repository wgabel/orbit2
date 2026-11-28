// Shared published-build server; both smoke suites reject stale module URLs.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = await import(pathToFileURL(resolve(process.env.ORBIT_PLAYWRIGHT_DIR, "index.mjs")));
const root = resolve("publish/wwwroot");
const version = process.env.GITHUB_SHA;
assert.ok(version && process.env.ORBIT_CHROME);
const requests = new Set();
const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml" };
const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const path = url.pathname;
    requests.add(path);
    try {
        if (["audio", "persistence"].some(directory => path.startsWith(`/_content/Orbit.Infrastructure/${directory}/`)))
            throw new Error("Unversioned browser assets are stale");
        if (path.startsWith("/css/") || path.startsWith("/js/"))
            throw new Error("Unversioned editor assets are stale");
        const file = resolve(root, "." + (path === "/" ? "/index.html" : path));
        if (!file.startsWith(root + sep)) throw new Error("Outside static assets");
        let bytes = await readFile(file);
        // Model a cached entry from the previous release, while the manifest is fresh.
        if (path === "/" && url.searchParams.has("test-stale") && !url.searchParams.has("orbit-build"))
            bytes = Buffer.from(bytes.toString("utf8").replace(`name="orbit-build" content="${version}"`,
                'name="orbit-build" content="' + "0".repeat(40) + '"'));
        response.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
        response.end(bytes);
    } catch (error) { response.writeHead(404); response.end(String(error)); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

export { chromium, server, version, requests };
