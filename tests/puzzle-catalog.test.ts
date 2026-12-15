import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { getObjectSize } from "../src/shared/object-catalog.js";
import type { ClientMessage, Vec3 } from "../src/shared/protocol.js";
import { interact, startProgress, viewState } from "../src/server/puzzles.js";
import type { Progress } from "../src/server/puzzles.js";
import { loadRooms, readRoom } from "../src/server/rooms.js";
import type { RoomDefinition } from "../src/server/rooms.js";
import { SessionStore } from "../src/server/storage.js";

function act(room: RoomDefinition, progress: Progress, action: Extract<ClientMessage, { objectId: string }>, position?: Vec3): Progress {
  const object = room.objects.find(({ id }) => id === action.objectId)!;
  const result = interact(room, progress, "player", position ?? object.position, action);
  assert.ok(!("error" in result), "error" in result ? result.error : "");
  assert.ok("progress" in result && result.progress, `Action ${action.type} should update progress`);
  return result.progress;
}

function containerRoom(): RoomDefinition {
  return readRoom({
    id: "contained-items", size: { width: 8, depth: 8, height: 3 }, spawns: [{ position: [1, 0, 1] }],
    objects: [
      { id: "hint", template: "wall-notice", location: { position: [1, 1, 1] }, logic: { starting: true, content: "A leading zero matters: 0427" } },
      { id: "cabinet", template: "wooden-cabinet", location: { position: [3, 0, 3] }, lock: { template: "numeric-keypad", code: "0427", clues: ["hint"] } },
      { id: "paper", template: "loose-note", location: { on: "cabinet", anchor: "interior" }, logic: { starting: true, content: "A hidden paper." } },
      { id: "tile", template: "puzzle-tile", location: { on: "cabinet", anchor: "interior", offset: [0.2, 0, 0] } },
      { id: "key", template: "brass-key", location: { on: "cabinet", anchor: "interior", offset: [-0.2, 0, 0] } },
    ],
  });
}

test("resolved models reach the player without leaking code answers", () => {
  const room = containerRoom();
  const state = viewState(room, startProgress(room), "player");
  const cabinet = state.objects.find(({ id }) => id === "cabinet")!;
  assert.equal(cabinet.template, "wooden-cabinet");
  assert.equal(cabinet.appearance?.model, "cabinet");
  assert.deepEqual(getObjectSize(cabinet), getObjectSize(room.objects.find(({ id }) => id === "cabinet")!));
  const { mount, ...mechanism } = cabinet.lock!;
  assert.deepEqual(mechanism, { type: "code-lock", available: true, digits: 4 });
  assert.equal(JSON.stringify(cabinet).includes("0427"), false);
});

test("interior anchors hide notes, keys, and tiles until the container opens; picked and dropped items stay synchronized", () => {
  const room = containerRoom();
  let progress = startProgress(room);
  assert.deepEqual(viewState(room, progress, "player").objects.map(({ id }) => id), ["hint", "cabinet"]);
  const unavailable = interact(room, progress, "player", [3, 0, 3], { type: "pickUpItem", objectId: "tile" });
  assert.ok("error" in unavailable);
  const incorrect = interact(room, progress, "player", [3, 0, 3], { type: "submitCode", objectId: "cabinet", code: "427" });
  assert.ok("error" in incorrect);
  progress = act(room, progress, { type: "submitCode", objectId: "cabinet", code: "0427" });
  assert.equal(viewState(room, progress, "player").objects.length, 5);
  progress = act(room, progress, { type: "pickUpItem", objectId: "paper" });
  assert.deepEqual(viewState(room, progress, "player").clues, [{ objectId: "paper", content: "A hidden paper." }]);
  assert.equal(viewState(room, progress, "teammate").objects.some(({ id }) => id === "paper"), false);
  assert.equal(viewState(room, progress, "teammate").heldItems.length, 0);
  progress = act(room, progress, { type: "dropItem", objectId: "paper" }, [5, 0, 5]);
  const dropped = viewState(room, progress, "teammate").objects.find(({ id }) => id === "paper")!;
  assert.deepEqual(dropped.position, [5, getObjectSize(dropped)[2] / 2 + 0.001, 6]);
  assert.equal(viewState(room, progress, "player").heldItems.length, 0);
});

test("saved sessions retain resolved template appearance and placement independently of source edits", () => {
  const room = containerRoom();
  const store = new SessionStore(":memory:");
  try {
    const session = store.create(room, "Author");
    const saved = store.get(session.code)!;
    assert.deepEqual(saved.room, JSON.parse(JSON.stringify(room)));
    room.objects[0].appearance!.colors.body = "#abcdef";
    room.objects[0].position[0] = 7;
    assert.notDeepEqual(store.get(session.code)!.room.objects[0], room.objects[0]);
    assert.deepEqual(viewState(saved.room, saved.progress, session.participant.id).objects[0].appearance, saved.room.objects[0].appearance);
  } finally { store.close(); }
});

test("drop clearance uses custom furniture dimensions rather than the old prop size", () => {
  const room = readRoom({
    id: "scaled-obstacles", size: { width: 8, depth: 8, height: 3 }, spawns: [{ position: [1, 0, 1] }],
    objects: [
      { id: "key", template: "brass-key", location: { position: [1, 0.05, 1] } },
      { id: "wide-block", template: "plain-prop", appearance: { size: [2, 1, 2] }, location: { position: [4.7, 0, 4] } },
    ],
  });
  const progress = act(room, startProgress(room), { type: "pickUpItem", objectId: "key" });
  const blocked = interact(room, progress, "player", [4, 0, 3], { type: "dropItem", objectId: "key" });
  assert.ok("error" in blocked);
  room.objects[1].appearance!.size = [0.5, 1, 0.5];
  const clear = interact(room, progress, "player", [4, 0, 3], { type: "dropItem", objectId: "key" });
  assert.ok("progress" in clear);
});

test("legacy room JSON remains playable without template fields", () => {
  const room = readRoom({
    id: "legacy", size: { width: 8, depth: 6, height: 3 }, spawns: [{ position: [1, 0, 1] }],
    objects: [
      { id: "note", type: "document", location: { position: [2, 0.01, 2] }, logic: { starting: true, content: "0427" } },
      { id: "safe", type: "safe", location: { position: [3, 0, 3] }, logic: { id: "open-safe", starting: true, requiredClues: ["note"], mechanism: { type: "code-lock", code: "0427" }, completesRoom: true } },
    ],
  });
  const progress = act(room, startProgress(room), { type: "submitCode", objectId: "safe", code: "0427" });
  assert.equal(progress.complete, true);
});

test("both original catalog rooms retain their complete solve paths", () => {
  const rooms = loadRooms(resolve("rooms"));
  for (const id of ["first-room", "midnight-archive"]) {
    const room = rooms.get(id);
    assert.ok(room, `${id} should load`);
    let progress = startProgress(room);
    // Reach each available lock with the correct authored answer, preserving dependencies.
    for (let pass = 0; pass < room.objects.length && !progress.complete; pass++) {
      let changed = false;
      for (const object of room.objects) {
        if (progress.complete) break;
        const lock = object.logic;
        if (lock?.kind !== "lock" || progress.solved.includes(lock.id) || !progress.available.includes(lock.id)) continue;
        if (!viewState(room, progress, "player").objects.some(({ id }) => id === object.id)) continue;
        if (lock.mechanism.type === "code-lock") {
          progress = act(room, progress, { type: "submitCode", objectId: object.id, code: lock.mechanism.code });
        } else {
          const itemId = lock.requiredClues[0];
          if (!viewState(room, progress, "player").objects.some(({ id }) => id === itemId)) continue;
          progress = act(room, progress, { type: "pickUpItem", objectId: itemId });
          progress = act(room, progress, lock.mechanism.type === "key-lock"
            ? { type: "useKey", objectId: object.id, keyId: itemId }
            : { type: "insertPiece", objectId: object.id, itemId });
        }
        changed = true;
      }
      if (!changed) break;
    }
    assert.equal(progress.complete, true, `${room.id} should be completable`);
    assert.equal(viewState(room, progress, "player").complete, true);
  }
});
