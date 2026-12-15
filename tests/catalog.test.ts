import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_OBJECT_TEMPLATES, getDefaultAppearance, getObjectSize, isSolidObject } from "../src/shared/object-catalog.js";
import { DEFAULT_CATALOG, loadCatalog, readCatalog } from "../src/server/object-catalog.js";
import { readRoom } from "../src/server/rooms.js";

const room = (objects: unknown[]) => ({ id: "catalog-test", size: { width: 8, depth: 6, height: 3 }, spawns: [{ position: [1, 0, 1] }], objects });
const note = { id: "note", template: "loose-note", location: { position: [2, 1, 2] }, logic: { starting: true, content: "0427" } };
const safe = { id: "safe", template: "small-metal-safe", location: { position: [4, 0, 3] }, lock: { template: "numeric-keypad", code: "0427", clues: ["note"] } };

test("all builtins have complete appearances and independent behavior categories", () => {
  assert.ok(DEFAULT_OBJECT_TEMPLATES.length >= 20);
  for (const id of ["holmes-magnifier", "boot-evidence-tray", "holmes-evidence-drawer", "london-route-board", "route-tracing-sheet", "courier-telegraph", "courier-dispatch-box", "moon-tile", "anchor-tile", "crown-tile", "holmes-writing-desk", "holmes-bookshelf", "holmes-fireplace"]) {
    assert.ok(DEFAULT_OBJECT_TEMPLATES.some((template) => template.id === id), `built-in template ${id}`);
  }
  assert.equal(DEFAULT_CATALOG.locks.size, 3);
  for (const template of DEFAULT_OBJECT_TEMPLATES) {
    assert.equal(template.appearance.size.length, 3);
    assert.ok(template.appearance.size.every((dimension) => dimension > 0));
    assert.ok(Object.values(template.appearance.colors).every((color) => /^#[0-9a-f]{6}$/i.test(color)));
  }
  assert.equal(isSolidObject({ type: "safe" }), true);
  assert.equal(isSolidObject({ type: "document" }), false);
  assert.deepEqual(getObjectSize({ type: "safe" }), getDefaultAppearance("safe").size);
});

test("templates resolve to complete snapshot data and preserve leading-zero code strings", () => {
  const parsed = readRoom(room([note, safe]));
  assert.equal(parsed.objects[0].canBePickedUp, true);
  assert.equal(parsed.objects[1].appearance?.model, "safe");
  assert.deepEqual(parsed.objects[1].logic, { kind: "lock", id: "open-safe", starting: true, requiredClues: ["note"], mechanism: { type: "code-lock", code: "0427" }, reveals: undefined, completesRoom: false });
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)).objects[1].appearance, parsed.objects[1].appearance);
});

test("custom templates can inherit across documents, merge colors, and resize anchors", () => {
  const catalog = readCatalog([
    { objects: [{ id: "red-large-safe", extends: "large-safe", appearance: { colors: { body: "#a34937" } } }] },
    { objects: [{ id: "large-safe", extends: "small-metal-safe", appearance: { size: [1.9, 1.82, 1.56] } }] },
  ]);
  const template = catalog.objects.get("red-large-safe")!;
  assert.equal(template.appearance.colors.body, "#a34937");
  assert.equal(template.appearance.colors.detail, "#c79d58");
  assert.deepEqual(template.anchors.top.position, [0, 1.82, 0]);
  assert.deepEqual(DEFAULT_CATALOG.objects.get("small-metal-safe")!.appearance.size, [0.95, 0.91, 0.78]);
});

test("custom lock aliases resolve to an existing mechanism", () => {
  const catalog = readCatalog([{ locks: [{ id: "archive-keypad", extends: "numeric-keypad" }] }]);
  const parsed = readRoom(room([note, { ...safe, lock: { ...safe.lock, template: "archive-keypad" } }]), catalog);
  assert.equal(parsed.objects[1].logic?.kind, "lock");
  assert.equal(parsed.objects[1].logic?.kind === "lock" && parsed.objects[1].logic.mechanism.type, "code-lock");
});

test("custom lock mount coordinates and rotations resolve into snapshots and scale with instance dimensions", () => {
  const catalog = readCatalog([{ objects: [{ id: "side-keypad-safe", extends: "small-metal-safe", anchors: { lockMount: { position: [0.2, 0.4, 0.3], rotation: [0, 30, 0] } } }] }]);
  const parsed = readRoom(room([note, { ...safe, template: "side-keypad-safe", appearance: { size: [1.9, 1.82, 1.56] }, location: { position: [4, 0, 3], rotation: [0, 90, 0] } }]), catalog);
  assert.deepEqual(parsed.objects[1].lockMount, { position: [0.4, 0.8, 0.6], rotation: [0, 30, 0] });
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)).objects[1].lockMount, parsed.objects[1].lockMount);
  assert.deepEqual(catalog.objects.get("side-keypad-safe")!.anchors.lockMount.position, [0.2, 0.4, 0.3]);
});

test("interior and top placements resolve forward references and rotate with parent", () => {
  const parsed = readRoom(room([
    { id: "key", template: "brass-key", location: { on: "safe", anchor: "interior" } },
    { ...note, location: { on: "safe", anchor: "top" } },
    { ...safe, location: { position: [4, 0, 3], rotation: [0, 90, 0] } },
  ]));
  assert.equal(parsed.objects[0].insideObjectId, "safe");
  assert.ok(Math.abs(parsed.objects[0].position[0] - 4.117) < 1e-10);
  assert.ok(Math.abs(parsed.objects[0].position[1] - (0.78 * 0.095 + 0.042 / 2 + 0.001)) < 1e-10);
  assert.ok(Math.abs(parsed.objects[0].position[2] - 3) < 1e-10);
  assert.equal(parsed.objects[1].position[1], 0.913);
  assert.equal(parsed.objects[1].insideObjectId, undefined);
});

test("anchor offsets are expressed in the anchor's rotated local frame", () => {
  const parsed = readRoom(room([{ ...note, location: { on: "safe", anchor: "top", offset: [0, 0, 0.1] } }, safe]));
  assert.ok(Math.abs(parsed.objects[0].position[1] - 1.013) < 1e-10);
  assert.ok(Math.abs(parsed.objects[0].position[2] - 3) < 1e-10);
});

test("instance size overrides change anchor locations without changing catalog", () => {
  const parsed = readRoom(room([{ ...note, location: { on: "safe", anchor: "top" } }, { ...safe, appearance: { size: [0.95, 1.82, 0.78] } }]));
  assert.equal(parsed.objects[0].position[1], 1.823);
  assert.equal(DEFAULT_CATALOG.objects.get("small-metal-safe")!.appearance.size[1], 0.91);
});

test("surface placement clears paper, keys and tiles and does not mutate authored offsets", () => {
  const catalog = readCatalog([{ objects: [{ id: "deep-safe", extends: "small-metal-safe", appearance: { size: [1.9, 0.91, 1.56] } }] }]);
  const raw = room([
    note,
    { ...safe, template: "deep-safe" },
    { id: "key", template: "brass-key", location: { on: "safe", anchor: "interior", offset: [0, 0, 0.02] } },
    { id: "tile", template: "puzzle-tile", location: { on: "safe", anchor: "interior" } },
  ]);
  const parsed = readRoom(raw, catalog);
  const floorHeight = 0.91 * 0.095;
  assert.ok(parsed.objects[2].position[1] - 0.042 / 2 > floorHeight);
  assert.ok(parsed.objects[3].position[1] - 0.035 / 2 > floorHeight);
  assert.deepEqual(raw.objects[2].location.offset, [0, 0, 0.02]);
  assert.deepEqual(readRoom(raw, catalog), parsed);
});

test("anchor orientation composes with parent pitch and child roll", () => {
  const parsed = readRoom(room([
    { ...note, location: { on: "safe", anchor: "top", rotation: [0, 0, 90] } },
    { ...safe, location: { position: [4, 1, 3], rotation: [90, 0, 0] } },
  ]));
  assert.ok(Math.abs(parsed.objects[0].position[1] - 1) < 1e-10);
  assert.ok(Math.abs(parsed.objects[0].position[2] - 3.913) < 1e-10);
  assert.ok(Math.abs(parsed.objects[0].rotation[0]) < 1e-10);
  assert.ok(Math.abs(parsed.objects[0].rotation[2] - 90) < 1e-10);
});

test("legacy JSON remains accepted with its original pickup defaults and IDs", () => {
  const parsed = readRoom(room([
    { id: "legacy-note", type: "document", location: { position: [2, 0.01, 2] }, logic: { starting: true, content: "Code 0427" } },
    { id: "legacy-safe", type: "safe", location: { position: [4, 0, 3] }, logic: { id: "open-legacy-safe", starting: true, requiredClues: ["legacy-note"], mechanism: { type: "code-lock", code: "0427" } } },
  ]));
  assert.equal(parsed.objects[0].canBePickedUp, undefined);
  assert.equal(parsed.objects[0].appearance, undefined);
  assert.equal(parsed.objects[1].logic?.kind === "lock" && parsed.objects[1].logic.id, "open-legacy-safe");
});

test("catalog rejects unknown parents, cycles, duplicate IDs, invalid colors and dimensions", () => {
  for (const [definition, expected] of [
    [{ objects: [{ id: "bad", extends: "missing" }] }, /unknown object template/],
    [{ objects: [{ id: "a", extends: "b" }, { id: "b", extends: "a" }] }, /inheritance cycle/],
    [{ objects: [{ id: "loose-note", extends: "loose-note" }] }, /duplicate catalog template/],
    [{ objects: [{ id: "bad", extends: "loose-note", appearance: { colors: { body: "red" } } }] }, /hex color/],
    [{ objects: [{ id: "bad", extends: "loose-note", appearance: { size: [1, -1, 1] } }] }, /positive dimensions/],
    [{ objects: [{ id: "bad", extends: "loose-note", appearance: { model: "safe" } }] }, /incompatible/],
    [{ locks: [{ id: "a", extends: "b" }, { id: "b", extends: "a" }] }, /inheritance cycle/],
  ] as const) assert.throws(() => readCatalog([definition]), expected);
});

test("room references reject bad templates, locks, anchors, placement cycles and containment cycles", () => {
  assert.throws(() => readRoom(room([{ ...note, template: "missing" }])), /unknown object template/);
  assert.throws(() => readRoom(room([note, { ...safe, lock: { ...safe.lock, template: "missing" } }])), /unknown lock template/);
  assert.throws(() => readRoom(room([{ ...note, location: { on: "safe", anchor: "missing" } }, safe])), /unknown anchor/);
  assert.throws(() => readRoom(room([{ ...note, location: { on: "safe", anchor: "top" } }, { ...safe, location: { on: "note", anchor: "top" } }])), /placement cycle/);
  assert.throws(() => readRoom(room([note, { ...safe, insideObjectId: "other" }, { ...safe, id: "other", insideObjectId: "safe" }])), /containment cycle/);
  assert.throws(() => readRoom(room([note, { ...safe, lock: { ...safe.lock, clues: ["missing"] } }])), /must reference/);
  assert.throws(() => readRoom(room([{ ...note, location: { on: "safe", anchor: "interior" } }, { ...safe, lock: undefined }])), /must be inside an object that opens/);
});

test("repository example catalog and rooms load", () => {
  const catalog = loadCatalog("catalog");
  assert.ok(catalog.objects.has("archive-cabinet"));
  for (const filename of ["rooms/first-room.json", "rooms/midnight-archive.json"]) {
    const definitions = JSON.parse(readFileSync(filename, "utf8"));
    for (const definition of definitions) assert.ok(readRoom(definition, catalog).objects.length > 0);
  }
});
