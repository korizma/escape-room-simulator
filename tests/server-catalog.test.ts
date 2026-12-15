import assert from "node:assert/strict";
import { once } from "node:events";
import { resolve } from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createGameServer } from "../src/server/game-server.js";
import type { ClientMessage, ServerMessage } from "../src/shared/protocol.js";

function receive(socket: WebSocket, predicate: (message: ServerMessage) => boolean): Promise<ServerMessage> {
  return new Promise((resolveMessage, reject) => {
    const timeout = setTimeout(() => { socket.off("message", listener); reject(new Error("Timed out waiting for game state")); }, 5000);
    function listener(data: unknown) {
      const message = JSON.parse(String(data)) as ServerMessage;
      if (!predicate(message)) return;
      clearTimeout(timeout);
      socket.off("message", listener);
      resolveMessage(message);
    }
    socket.on("message", listener);
  });
}

function send(socket: WebSocket, message: ClientMessage): void { socket.send(JSON.stringify(message)); }

test("catalog gallery is served and resolved objects synchronize through real multiplayer messages", { timeout: 15000 }, async () => {
  const game = createGameServer({ database: ":memory:", rooms: resolve("rooms") });
  const sockets: WebSocket[] = [];
  try {
    game.server.listen(0, "127.0.0.1");
    await once(game.server, "listening");
    const address = game.server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const redirect = await fetch(`${base}/catalog`, { redirect: "manual" });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get("location"), "/catalog/");
    const gallery = await fetch(`${base}/catalog/`);
    assert.equal(gallery.status, 200);
    assert.match(await gallery.text(), /Object catalog/i);
    const reference = await fetch(`${base}/catalog/reference-sheet.png`);
    assert.equal(reference.headers.get("content-type"), "image/png");
    assert.ok((await reference.arrayBuffer()).byteLength > 1000);
    assert.equal((await fetch(`${base}/catalog/room-format.md`)).status, 200);
    assert.equal((await fetch(`${base}/catalog/archive.json`)).status, 200);

    const host = new WebSocket(`${base.replace("http:", "ws:")}/ws`);
    sockets.push(host);
    await once(host, "open");
    let pending = receive(host, (message) => message.type === "snapshot");
    send(host, { type: "create", roomId: "first-room", name: "Host" });
    const snapshot = await pending;
    assert.equal(snapshot.type, "snapshot");
    if (snapshot.type !== "snapshot") throw new Error("Expected snapshot");
    assert.equal(snapshot.state.objects.some(({ id }) => id === "exit-key"), false);
    assert.equal(snapshot.state.objects.find(({ id }) => id === "safe")!.appearance!.model, "safe");

    const guest = new WebSocket(`${base.replace("http:", "ws:")}/ws`);
    sockets.push(guest);
    await once(guest, "open");
    pending = receive(guest, (message) => message.type === "snapshot");
    send(guest, { type: "join", code: snapshot.code, name: "Guest" });
    const joined = await pending;
    assert.equal(joined.type, "snapshot");
    if (joined.type !== "snapshot") throw new Error("Expected snapshot");
    assert.deepEqual(joined.state.objects, snapshot.state.objects);

    send(host, { type: "move", position: [4.5, 0, 3.5], yaw: 0 });
    const hostUpdate = receive(host, (message) => message.type === "state" && message.state.objects.some(({ id }) => id === "exit-key"));
    const guestUpdate = receive(guest, (message) => message.type === "state" && message.state.objects.some(({ id }) => id === "exit-key"));
    send(host, { type: "submitCode", objectId: "safe", code: "0427" });
    const [openedHost, openedGuest] = await Promise.all([hostUpdate, guestUpdate]);
    assert.equal(openedHost.type, "state");
    assert.equal(openedGuest.type, "state");
    if (openedGuest.type !== "state") throw new Error("Expected state");
    const key = openedGuest.state.objects.find(({ id }) => id === "exit-key")!;
    assert.equal(key.template, "brass-key");
    assert.equal(key.canBePickedUp, true);
    assert.equal(openedGuest.state.objects.find(({ id }) => id === "safe")!.open, true);
  } finally {
    for (const socket of sockets) socket.terminate();
    game.close();
    if (game.server.listening) await once(game.server, "close");
  }
});
