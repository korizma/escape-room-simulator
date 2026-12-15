import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { StaticAssets } from "../src/server/static-assets.js";

test("static assets negotiate, cache and revalidate representations without altering their contents", async () => {
  const directory = await mkdtemp(join(tmpdir(), "escape-assets-"));
  const filename = join(directory, "asset.txt");
  const original = Buffer.from("Readable clue with its original spacing.\n".repeat(100));
  await writeFile(filename, original);
  const assets = new StaticAssets();
  const server = createServer((req, res) => {
    void assets.serve(req, res, filename, req.url === "/binary" ? "image/png" : "text/plain; charset=utf-8").catch(() => res.writeHead(500).end());
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const port = address.port;
    function get(headers: IncomingHttpHeaders = {}, method = "GET", path = "/") {
      return new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
        const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
          res.on("error", reject);
        });
        req.on("error", reject);
        req.end();
      });
    }
    const coldHead = await get({}, "HEAD");
    assert.equal(coldHead.status, 200);
    assert.equal(Number(coldHead.headers["content-length"]), original.length);
    assert.equal(coldHead.body.length, 0);
    const coldCompressedHead = await get({ "accept-encoding": "gzip" }, "HEAD");
    assert.equal(coldCompressedHead.headers["content-encoding"], "gzip");
    assert.equal(coldCompressedHead.body.length, 0);
    const identity = await get();
    assert.deepEqual(identity.body, original);
    assert.equal(identity.headers.etag, coldHead.headers.etag);
    assert.equal(identity.headers["cache-control"], "public, no-cache");
    assert.equal(identity.headers.vary, "Accept-Encoding");
    const compressed = await get({ "accept-encoding": "br;q=0.5, gzip;q=1" });
    assert.equal(compressed.headers["content-encoding"], "gzip");
    assert.deepEqual(gunzipSync(compressed.body), original);
    assert.ok(compressed.body.length < original.length / 2);
    assert.notEqual(compressed.headers.etag, identity.headers.etag);
    const warmHead = await get({ "accept-encoding": "gzip" }, "HEAD");
    assert.equal(Number(warmHead.headers["content-length"]), compressed.body.length);
    const br = await get({ "accept-encoding": "gzip;q=0, br" });
    assert.equal(br.headers["content-encoding"], "br");
    assert.deepEqual(brotliDecompressSync(br.body), original);
    const preferredIdentity = await get({ "accept-encoding": "gzip;q=0.2, identity;q=1" });
    assert.equal(preferredIdentity.headers["content-encoding"], undefined);
    assert.deepEqual(preferredIdentity.body, original);
    const disabled = await get({ "accept-encoding": "gzip;q=0, br;q=0" });
    assert.deepEqual(disabled.body, original);
    assert.equal((await get({ "accept-encoding": "*;q=0" })).status, 406);
    assert.equal((await get({ "accept-encoding": "*;q=0, identity;q=1" })).status, 200);
    const binary = await get({ "accept-encoding": "br, gzip" }, "GET", "/binary");
    assert.equal(binary.headers["content-encoding"], undefined);
    assert.deepEqual(binary.body, original);
    const unmodified = await get({ "if-none-match": `"other", W/${identity.headers.etag}` });
    assert.equal(unmodified.status, 304);
    assert.equal(unmodified.body.length, 0);
    assert.equal((await get({ "if-modified-since": identity.headers["last-modified"] })).status, 304);
    assert.equal((await get({ "if-none-match": '"wrong"', "if-modified-since": identity.headers["last-modified"] })).status, 200);
    assert.equal((await get({ "if-none-match": identity.headers.etag, "accept-encoding": "gzip" })).status, 200);
    const concurrent = await Promise.all(Array.from({ length: 12 }, () => get({ "accept-encoding": "br" })));
    for (const result of concurrent) assert.deepEqual(brotliDecompressSync(result.body), original);
    // A live rebuild must invalidate both the cached content and compressed variants.
    const replacement = Buffer.from("Updated clue with its original spacing.\n".repeat(100));
    await writeFile(filename, replacement);
    const changed = await get({ "if-none-match": compressed.headers.etag, "accept-encoding": "gzip" });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.etag, compressed.headers.etag);
    assert.deepEqual(gunzipSync(changed.body), replacement);
    await rm(filename);
    assert.equal((await get()).status, 500);
    await writeFile(filename, original);
    assert.deepEqual((await get()).body, original);
  } finally {
    server.close();
    if (server.listening) await once(server, "close");
    await rm(directory, { recursive: true, force: true });
  }
});
