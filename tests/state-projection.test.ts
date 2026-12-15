import assert from "node:assert/strict";
import test from "node:test";
import { createStateViews, startProgress } from "../src/server/puzzles.js";
import { readRoom } from "../src/server/rooms.js";

function room() {
  return readRoom({
    id: "projection", size: { width: 8, depth: 8, height: 3 }, spawns: [{ position: [1, 0, 1] }],
    objects: [
      { id: "hint", template: "wall-notice", location: { position: [1, 1, 1] }, logic: { starting: true, content: "Use 0427" } },
      { id: "cabinet", template: "wooden-cabinet", location: { position: [3, 0, 3] }, lock: { template: "numeric-keypad", code: "0427", clues: ["hint"] } },
      { id: "paper", template: "loose-note", location: { on: "cabinet", anchor: "interior" }, logic: { starting: true, content: "Inside" } },
      { id: "key", template: "brass-key", location: { position: [2, 0.1, 2] } },
    ],
  });
}

test("one broadcast shares room data while inventories, order, and timers remain correct", () => {
  const definition = room();
  const progress = {
    ...startProgress(definition),
    inspected: ["hint", "paper", "missing"],
    held: [{ objectId: "key", playerId: "host" }, { objectId: "paper", playerId: "guest" }],
    deadlineAt: 10_000,
  };
  const views = createStateViews(definition, progress, 1200);
  const host = views("host"), guest = views("guest"), observer = views("observer");
  assert.deepEqual(host.objects.map(({ id }) => id), ["hint", "cabinet"]);
  assert.deepEqual(host.heldItems.map(({ id }) => id), ["key"]);
  assert.deepEqual(guest.heldItems.map(({ id }) => id), ["paper"]);
  assert.deepEqual(observer.heldItems, []);
  assert.deepEqual(host.clues, [{ objectId: "hint", content: "Use 0427" }, { objectId: "paper", content: "Inside" }]);
  assert.equal(host.objects, guest.objects);
  assert.equal(host.clues, guest.clues);
  assert.equal(host.remainingMs, 8800);
  assert.equal(host.remainingMs, guest.remainingMs);
  assert.ok(!JSON.stringify(host.objects.find(({ id }) => id === "cabinet")).includes("0427"));
  assert.equal(createStateViews(definition, progress, 12_000)("host").remainingMs, 0);
});

test("projections refresh after progress or authored room changes and preserve dropped poses", () => {
  const definition = room();
  const initial = startProgress(definition);
  const before = createStateViews(definition, initial)("host");
  const cabinet = definition.objects.find(({ id }) => id === "cabinet")!;
  assert.equal(cabinet.logic?.kind, "lock");
  if (cabinet.logic?.kind !== "lock") throw new Error("Expected lock");
  const progress = {
    ...initial, solved: [cabinet.logic.id], inspected: ["paper"],
    dropped: [{ objectId: "paper", position: [5, 0.003, 6] as [number, number, number], rotation: [-90, 0, 0] as [number, number, number] }],
  };
  const after = createStateViews(definition, progress)("guest");
  assert.equal(before.objects.some(({ id }) => id === "paper"), false);
  assert.equal(before.objects.find(({ id }) => id === "cabinet")?.open, false);
  assert.equal(after.objects.find(({ id }) => id === "cabinet")?.open, true);
  assert.deepEqual(after.objects.find(({ id }) => id === "paper")?.position, [5, 0.003, 6]);
  const clue = definition.objects.find(({ id }) => id === "paper")!.logic;
  if (clue?.kind !== "clue") throw new Error("Expected clue");
  clue.content = "Changed after projection";
  assert.deepEqual(after.clues, [{ objectId: "paper", content: "Inside" }]);
  assert.deepEqual(createStateViews(definition, progress)("guest").clues, [{ objectId: "paper", content: "Changed after projection" }]);
});
