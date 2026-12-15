import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { before, test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { build } from "esbuild";
import type { ObjectView, RoomStateView, ServerMessage } from "../src/shared/protocol.js";

// Exercise the actual client message and dialog flow without WebGL or a browser.
let clientScript: string;
before(async () => {
  const bundle = await build({
    stdin: {
      contents: await readFile(resolve("src/client/main.ts"), "utf8") + "\nexport { receive, enterRoom, openKeypad };",
      loader: "ts", resolveDir: resolve("src/client"),
    },
    bundle: true, write: false, format: "iife", globalName: "client",
    plugins: [{
      name: "fake-room-scene",
      setup(build) {
        build.onResolve({ filter: /room-scene\.js$/ }, () => ({ path: "scene", namespace: "test" }));
        build.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export const RoomScene = globalThis.TestRoomScene;" }));
      },
    }],
  });
  clientScript = bundle.outputFiles[0].text;
});

function createClient() {
  class Node extends EventTarget {
    open = false;
    hidden = false;
    textContent = "";
    value = "";
    dataset = {};
    children: unknown[] = [];
    attributes = new Map<string, string>();
    append(...children: unknown[]) { this.children.push(...children); }
    replaceChildren(...children: unknown[]) { this.children = children; }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    removeAttribute(name: string) { this.attributes.delete(name); }
    hasAttribute(name: string) { return this.attributes.has(name); }
    toggleAttribute(name: string, force: boolean) { if (force) this.attributes.set(name, ""); else this.attributes.delete(name); }
    focus() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  const nodes = new Map<string, Node>();
  const node = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, new Node());
    return nodes.get(id)!;
  };
  const captures: boolean[] = [];
  let enabled = false;
  class FakeScene {
    enable(capture: boolean) { enabled = true; captures.push(capture); }
    disable() { enabled = false; }
    updateObjects() {}
    updatePlayers() {}
    setHeldItem() {}
  }
  const context = createContext({
    TestRoomScene: FakeScene,
    HTMLButtonElement: Node,
    document: { getElementById: node, createElement: () => new Node(), createTextNode: (data: string) => ({ data }) },
    window: Object.assign(new EventTarget(), {
      location: { hash: "", pathname: "/", origin: "http://localhost", href: "http://localhost/" },
      history: { replaceState() {} },
      localStorage: { length: 0, setItem() {} },
      setTimeout: () => 1,
    }),
    clearTimeout() {},
    fetch: async () => ({ ok: true, json: async () => ({ rooms: [] }) }),
    URL, URLSearchParams, console,
  });
  runInContext(clientScript, context);
  const app = context.client as {
    receive(message: ServerMessage): void;
    enterRoom(): void;
    openKeypad(id: string, digits: number): void;
  };
  const door: ObjectView = {
    id: "door", type: "door", position: [0, 0, 0], rotation: [0, 0, 0], canBePickedUp: false,
    lock: { type: "code-lock", available: true, digits: 4 }, open: false,
  };
  const initial: RoomStateView = { objects: [door], heldItems: [], clues: [], complete: false };
  app.receive({
    type: "snapshot", code: "ABCDEF", rejoinToken: "token", room: { id: "test", size: { width: 10, height: 3, depth: 10 } },
    player: { id: "self", name: "Player", color: "#ffffff", position: [4, 0, 4], yaw: 0 }, players: [], state: initial,
  });
  app.enterRoom();
  assert.equal(enabled, true);
  captures.length = 0;
  app.openKeypad(door.id, 4);
  assert.equal(node("puzzle").open, true);
  assert.equal(enabled, false);
  return {
    app, node, captures, enabled: () => enabled,
    state: (overrides: Partial<RoomStateView> = {}) => app.receive({ type: "state", state: { ...initial, ...overrides } }),
    openedDoor: { ...door, open: true },
  };
}

test("a successful keypad unlock resumes gameplay with mouse capture", () => {
  const client = createClient();
  client.state({ objects: [client.openedDoor] });
  assert.equal(client.node("puzzle").open, false);
  assert.equal(client.enabled(), true);
  assert.deepEqual(client.captures, [true]);
  assert.notEqual(client.node("feedback").textContent, "Click the room to look around.");
  // Later broadcasts must not try to capture again.
  client.state({ objects: [client.openedDoor] });
  assert.deepEqual(client.captures, [true]);
});

test("incorrect codes and unrelated state updates keep the keypad open until success", () => {
  const client = createClient();
  client.app.receive({ type: "error", message: "Incorrect code." });
  client.state();
  assert.equal(client.node("puzzle").open, true);
  assert.equal(client.node("puzzle-error").textContent, "Incorrect code.");
  assert.equal(client.enabled(), false);
  assert.deepEqual(client.captures, []);
  client.state({ objects: [client.openedDoor] });
  assert.deepEqual(client.captures, [true]);
});

for (const finished of [{ complete: true }, { expired: true }]) {
  test(`${finished.complete ? "escaping" : "expiry"} closes the keypad without capturing the mouse`, () => {
    const client = createClient();
    client.state({ objects: [client.openedDoor], ...finished });
    assert.equal(client.node("puzzle").open, false);
    assert.equal(client.node("complete-screen").hidden, false);
    assert.equal(client.enabled(), false);
    assert.deepEqual(client.captures, []);
  });
}
