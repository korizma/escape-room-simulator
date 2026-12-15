import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { interact, startProgress, viewState } from "../src/server/puzzles.js";
import type { Progress } from "../src/server/puzzles.js";
import { loadRooms } from "../src/server/rooms.js";
import { SessionStore } from "../src/server/storage.js";
import type { ClientMessage, PuzzleAction } from "../src/shared/protocol.js";

function fixture() {
  const rooms = loadRooms(resolve("rooms"));
  assert.ok(rooms.has("first-room"), "legacy room still loads");
  const room = rooms.get("sherlock-holmes-silent-dispatch");
  assert.ok(room, "Sherlock room loads using the real catalog");
  let progress = startProgress(room);
  const act = (message: Extract<ClientMessage, { objectId: string }>, player = "detective") => {
    const object = room.objects.find(({ id }) => id === message.objectId);
    assert.ok(object, message.objectId);
    const outcome = interact(room, progress, player, [object.position[0], 0, object.position[2]], message);
    if (!("error" in outcome) && outcome.progress) progress = outcome.progress;
    return outcome;
  };
  const accept = (message: Extract<ClientMessage, { objectId: string }>, player?: string) => {
    const outcome = act(message, player);
    assert.ok(!("error" in outcome), "error" in outcome ? outcome.error : "");
    return outcome;
  };
  const puzzle = (objectId: string, action: PuzzleAction) => accept({ type: "puzzleAction", objectId, action });
  const pick = (objectId: string, player?: string) => accept({ type: "pickUpItem", objectId }, player);
  return { room, act, accept, puzzle, pick, view: (player = "detective") => viewState(room, progress, player),
    progress: () => progress, restore: (next: Progress) => { progress = next; } };
}

test("authored Sherlock clues have local artwork and room furniture stays within its walls", () => {
  const { room } = fixture();
  for (const object of room.objects) {
    for (const visual of [object.visual, object.detail]) {
      if (!visual) continue;
      const file = resolve(`public${visual.src}`);
      assert.ok(existsSync(file), `${object.id}: ${visual.src}`);
      assert.match(readFileSync(file, "utf8"), /<svg/);
    }
    if (!object.appearance || object.type === "door") continue;
    const [width, , depth] = object.appearance.size;
    const yaw = object.rotation[1] * Math.PI / 180;
    const halfX = (Math.abs(Math.cos(yaw)) * width + Math.abs(Math.sin(yaw)) * depth) / 2;
    const halfZ = (Math.abs(Math.sin(yaw)) * width + Math.abs(Math.cos(yaw)) * depth) / 2;
    // This bound concerns upright furniture; flat paper origins follow a different convention.
    if (object.type !== "prop" || object.canBePickedUp) continue;
    assert.ok(object.position[0] >= halfX - 0.01 && object.position[0] + halfX <= room.size.width + 0.01, `${object.id}: X bounds`);
    assert.ok(object.position[2] >= halfZ - 0.01 && object.position[2] + halfZ <= room.size.depth + 0.01, `${object.id}: Z bounds`);
  }
});

test("real room solves in either branch order and installed evidence survives a server restart", () => {
  const f = fixture();
  const directory = mkdtempSync(join(tmpdir(), "sherlock-walkthrough-"));
  let store = new SessionStore(join(directory, "sessions.sqlite"));
  try {
    const session = store.create(f.room, "Detective");
    assert.ok(!f.view().objects.some(({ id }) => id === "study-exit-key"));
    assert.ok("error" in f.act({ type: "pickUpItem", objectId: "anchor-tile" }));
    // Work the independent telegraph branch first.
    for (const symbolId of ["bridge", "wharf", "station"]) f.puzzle("telegraph", { type: "append", symbolId });
    f.puzzle("telegraph", { type: "submit" });
    f.pick("anchor-tile", "watson");
    // An item held by a teammate cannot also be installed by this player.
    assert.ok("error" in f.act({ type: "puzzleAction", objectId: "dispatch-box", action: { type: "place", slot: 1, itemId: "anchor-tile" } }));
    // P1 needs the magnifier and records a shared detail discovery.
    f.puzzle("boot-evidence", { type: "select", choiceId: "moon-card" });
    assert.ok("error" in f.act({ type: "puzzleAction", objectId: "boot-evidence", action: { type: "submit" } }));
    f.pick("magnifier");
    f.accept({ type: "inspect", objectId: "boot-evidence", toolId: "magnifier" });
    assert.ok(f.view("watson").clues.some(({ visual }) => visual?.src.endsWith("boot-evidence-detail.svg")));
    f.puzzle("boot-evidence", { type: "submit" });
    f.pick("moon-tile");
    f.pick("route-tracing-sheet");
    f.puzzle("route-board", { type: "install", itemId: "route-tracing-sheet" });
    f.puzzle("route-board", { type: "transform", pose: { x: 4, y: 1, turn: 1 } });
    f.puzzle("route-board", { type: "submit" });
    f.pick("crown-tile");
    f.puzzle("dispatch-box", { type: "place", slot: 0, itemId: "moon-tile" });
    store.save(session.code, f.progress());
    store.close();
    store = new SessionStore(join(directory, "sessions.sqlite"));
    const saved = store.get(session.code)!;
    f.restore(saved.progress);
    const restored = f.view();
    assert.ok(!restored.objects.some(({ id }) => id === "route-tracing-sheet" || id === "moon-tile"));
    const board = restored.objects.find(({ id }) => id === "route-board")?.puzzle;
    assert.ok(board?.type === "overlay-align" && board.installed && board.pose.x === 4 && board.pose.turn === 1);
    // Uninstalled held tiles return to their revealed pickup positions on restart.
    f.pick("anchor-tile");
    f.pick("crown-tile");
    f.puzzle("dispatch-box", { type: "place", slot: 1, itemId: "crown-tile" });
    f.puzzle("dispatch-box", { type: "place", slot: 2, itemId: "anchor-tile" });
    assert.ok("error" in f.act({ type: "puzzleAction", objectId: "dispatch-box", action: { type: "submit" } }));
    f.puzzle("dispatch-box", { type: "remove", slot: 1, itemId: "crown-tile" });
    f.puzzle("dispatch-box", { type: "remove", slot: 2, itemId: "anchor-tile" });
    f.puzzle("dispatch-box", { type: "place", slot: 1, itemId: "anchor-tile" });
    f.puzzle("dispatch-box", { type: "place", slot: 2, itemId: "crown-tile" });
    f.puzzle("dispatch-box", { type: "submit" });
    assert.ok(f.view().clues.some(({ objectId }) => objectId === "recovered-dispatch"));
    f.pick("study-exit-key");
    f.accept({ type: "useKey", objectId: "study-exit-door", keyId: "study-exit-key" });
    assert.equal(f.view().complete, true);
    assert.equal(f.view("watson").complete, true);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
