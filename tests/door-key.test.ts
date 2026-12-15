import assert from "node:assert/strict";
import test from "node:test";
import { keyForInteraction } from "../src/client/inventory.js";
import { INVENTORY_SLOT_COUNT } from "../src/shared/protocol.js";
import type { ObjectView } from "../src/shared/protocol.js";
import { interact, startProgress, viewState } from "../src/server/puzzles.js";
import { readRoom } from "../src/server/rooms.js";

function keyedRoom() {
  return readRoom({
    id: "keyed-door", size: { width: 8, depth: 8, height: 3 }, spawns: [{ position: [1, 0, 1] }],
    objects: [
      { id: "key", template: "brass-key", location: { position: [2, 0.05, 2] } },
      { id: "wrong-key", template: "brass-key", location: { position: [2.5, 0.05, 2] } },
      { id: "door", template: "wooden-door", location: { position: [4, 0, 4] }, lock: { template: "keyhole", clues: ["key"], completesRoom: true } },
      ...Array.from({ length: INVENTORY_SLOT_COUNT }, (_, index) => ({
        id: `item-${index}`, template: "plain-prop", canBePickedUp: true, location: { position: [1, 0, 1] },
      })),
    ],
  });
}

function item(id: string, type: ObjectView["type"]): ObjectView {
  return { id, type, position: [0, 0, 0], rotation: [0, 0, 0], canBePickedUp: true };
}

test("unlocking uses only the selected key, never a key elsewhere in inventory", () => {
  const key = item("key", "key");
  const paper = item("paper", "document");
  assert.equal(keyForInteraction([], 0), undefined);
  assert.equal(keyForInteraction([key], 0), "key");
  // A lone key must not be used automatically while an empty slot is selected.
  assert.equal(keyForInteraction([key], 1), undefined);
  assert.equal(keyForInteraction([paper, key], 0), undefined);
  assert.equal(keyForInteraction([paper, key], 1), "key");
  const wrongKey = item("wrong-key", "key");
  assert.equal(keyForInteraction([wrongKey, key], 0), "wrong-key");
  assert.equal(keyForInteraction([wrongKey, key], 2), undefined);
  assert.equal(keyForInteraction([wrongKey, key], 1), "key");
  assert.equal(keyForInteraction([paper], 1), undefined);
});

test("keyed doors reject missing, wrong, teammate-owned, and dropped keys; the matching owned key opens the door", () => {
  const room = keyedRoom();
  let progress = startProgress(room);
  const attempt = (keyId: string) => interact(room, progress, "player", [4, 0, 4], { type: "useKey", objectId: "door", keyId });
  const assertClosed = () => {
    assert.equal(progress.complete, false);
    assert.equal(viewState(room, progress, "player").objects.find(({ id }) => id === "door")?.open, false);
    assert.deepEqual(progress.usedKeys, []);
  };
  assert.ok("error" in attempt("key"));
  assertClosed();
  const wrongPickup = interact(room, progress, "player", [2.5, 0, 2], { type: "pickUpItem", objectId: "wrong-key" });
  assert.ok("progress" in wrongPickup && wrongPickup.progress);
  progress = wrongPickup.progress;
  assert.ok("error" in attempt("wrong-key"));
  assertClosed();
  const guestPickup = interact(room, progress, "guest", [2, 0, 2], { type: "pickUpItem", objectId: "key" });
  assert.ok("progress" in guestPickup && guestPickup.progress);
  progress = guestPickup.progress;
  assert.ok("error" in attempt("key"));
  assertClosed();
  const drop = interact(room, progress, "guest", [6, 0, 5], { type: "dropItem", objectId: "key" });
  assert.ok("progress" in drop && drop.progress);
  progress = drop.progress;
  assert.ok("error" in attempt("key"));
  assertClosed();
  const droppedKey = viewState(room, progress, "player").objects.find(({ id }) => id === "key")!;
  const pickup = interact(room, progress, "player", droppedKey.position, { type: "pickUpItem", objectId: "key" });
  assert.ok("progress" in pickup && pickup.progress);
  progress = pickup.progress;
  const keyId = keyForInteraction(viewState(room, progress, "player").heldItems, 1)!;
  const opened = attempt(keyId);
  assert.ok("progress" in opened && opened.progress);
  progress = opened.progress;
  assert.equal(progress.complete, true);
  assert.equal(viewState(room, progress, "guest").objects.find(({ id }) => id === "door")?.open, true);
  assert.deepEqual(progress.usedKeys, ["key"]);
  assert.deepEqual(progress.held, [{ objectId: "wrong-key", playerId: "player" }]);
});

test("keys require a free inventory slot so every collected key can be selected", () => {
  const room = keyedRoom();
  let progress = startProgress(room);
  for (let index = 0; index < INVENTORY_SLOT_COUNT; index++) {
    const result = interact(room, progress, "player", [1, 0, 1], { type: "pickUpItem", objectId: `item-${index}` });
    assert.ok("progress" in result && result.progress);
    progress = result.progress;
  }
  const full = interact(room, progress, "player", [2, 0, 2], { type: "pickUpItem", objectId: "key" });
  assert.deepEqual(full, { error: "Your inventory is full." });
  assert.ok(viewState(room, progress, "guest").objects.some(({ id }) => id === "key"));
  const drop = interact(room, progress, "player", [6, 0, 5], { type: "dropItem", objectId: "item-0" });
  assert.ok("progress" in drop && drop.progress);
  progress = drop.progress;
  const pickup = interact(room, progress, "player", [2, 0, 2], { type: "pickUpItem", objectId: "key" });
  assert.ok("progress" in pickup && pickup.progress);
  const items = viewState(room, pickup.progress, "player").heldItems;
  assert.equal(items.length, INVENTORY_SLOT_COUNT);
  assert.equal(keyForInteraction(items, INVENTORY_SLOT_COUNT - 1), "key");
});
