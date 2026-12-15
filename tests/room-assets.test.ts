import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { createGameServer } from "../src/server/game-server.js";

test("room artwork is served locally with the correct MIME type and bounded asset paths", async () => {
  const directory = mkdtempSync(join(tmpdir(), "sherlock-assets-"));
  const game = createGameServer({ database: join(directory, "sessions.sqlite"), rooms: resolve("rooms") });
  try {
    game.server.listen(0, "127.0.0.1");
    await once(game.server, "listening");
    const address = game.server.address();
    assert.ok(address && typeof address !== "string");
    const get = (path: string, method = "GET") => new Promise<{ status: number; type?: string; body: string }>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: address.port, path, method }, (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => { body += chunk; });
        response.on("end", () => resolve({ status: response.statusCode!, type: response.headers["content-type"], body }));
      });
      req.on("error", reject);
      req.end();
    });
    const image = await get("/room-assets/sherlock-holmes/boot-evidence.svg");
    assert.equal(image.status, 200);
    assert.equal(image.type, "image/svg+xml");
    assert.match(image.body, /<svg/);
    const head = await get("/room-assets/sherlock-holmes/boot-evidence.svg", "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.body, "");
    for (const path of ["/room-assets/sherlock-holmes/missing.svg", "/room-assets/../README.md", "/room-assets/%2e%2e/README.md", "/room-assets/sherlock-holmes/../../.git/config"]) {
      assert.equal((await get(path)).status, 404, path);
    }
    const catalog = JSON.parse((await get("/api/rooms")).body);
    const sherlock = catalog.rooms.find((room: { id: string }) => room.id === "sherlock-holmes-silent-dispatch");
    assert.equal(sherlock?.title, "The Silent Dispatch");
    assert.equal(sherlock?.objects, undefined);
  } finally {
    game.close();
    if (game.server.listening) await once(game.server, "close");
    rmSync(directory, { recursive: true, force: true });
  }
});
