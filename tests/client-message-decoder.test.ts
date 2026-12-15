import assert from "node:assert/strict";
import test from "node:test";
import { decodeClientMessage } from "../src/server/client-message-decoder.js";

test("decodes every client message variant", () => {
  const cases = [
    { type: "create", roomId: "room", name: "Ada" },
    { type: "create", roomId: "room", name: "Ada", timed: false },
    { type: "join", code: "abcd", name: "Ada" },
    { type: "resume", token: "anything" },
    { type: "recentSessionHosts", tokens: ["a".repeat(32)] },
    { type: "deleteSession", token: "a".repeat(32) },
    { type: "start" },
    { type: "move", position: [1, 2, 3], yaw: 1.5 },
    { type: "inspect", objectId: "box" },
    { type: "inspect", objectId: "footprint", toolId: "magnifier" },
    { type: "pickUpItem", objectId: "key" },
    { type: "dropItem", objectId: "key" },
    { type: "submitCode", objectId: "safe", code: "1234" },
    { type: "useKey", objectId: "door", keyId: "key" },
    { type: "insertPiece", objectId: "socket", itemId: "piece" },
    { type: "puzzleAction", objectId: "tray", action: { type: "select", choiceId: "moon-card" } },
    { type: "puzzleAction", objectId: "board", action: { type: "install", itemId: "sheet" } },
    { type: "puzzleAction", objectId: "board", action: { type: "remove", itemId: "sheet" } },
    { type: "puzzleAction", objectId: "board", action: { type: "transform", pose: { x: 4, y: 1, turn: 1 } } },
    { type: "puzzleAction", objectId: "board", action: { type: "transform", pose: { x: 4.25, y: 1.875, turn: 1 } } },
    { type: "puzzleAction", objectId: "telegraph", action: { type: "append", symbolId: "bridge" } },
    { type: "puzzleAction", objectId: "telegraph", action: { type: "undo" } },
    { type: "puzzleAction", objectId: "telegraph", action: { type: "clear" } },
    { type: "puzzleAction", objectId: "box", action: { type: "place", slot: 0, itemId: "moon" } },
    { type: "puzzleAction", objectId: "box", action: { type: "move", fromSlot: 0, slot: 1, itemId: "moon" } },
    { type: "puzzleAction", objectId: "box", action: { type: "remove", slot: 0, itemId: "moon" } },
    { type: "puzzleAction", objectId: "box", action: { type: "submit" } },
  ] as const;
  for (const message of cases) {
    assert.deepEqual(decodeClientMessage(JSON.stringify(message)), message);
  }
});

test("rejects malformed messages while preserving field rules", () => {
  for (const raw of ["{", "null", "[]", "1", "{}", JSON.stringify({ type: "missing" }),
    JSON.stringify({ type: "create", roomId: 1, name: "Ada" }),
    JSON.stringify({ type: "create", roomId: "room", name: "Ada", timed: "false" }),
    JSON.stringify({ type: "join", code: "A", name: null }),
    JSON.stringify({ type: "resume", token: 3 }),
    JSON.stringify({ type: "deleteSession", token: "bad" }),
    JSON.stringify({ type: "recentSessionHosts", tokens: ["bad"] }),
    JSON.stringify({ type: "recentSessionHosts", tokens: Array(101).fill("a".repeat(32)) }),
    JSON.stringify({ type: "move", position: [0, 1], yaw: 0 }),
    JSON.stringify({ type: "move", position: [0, Infinity, 0], yaw: 0 }),
    JSON.stringify({ type: "move", position: [0, 1, 0], yaw: NaN }),
    JSON.stringify({ type: "inspect", objectId: 1 }),
    JSON.stringify({ type: "inspect", objectId: "footprint", toolId: 1 }),
    JSON.stringify({ type: "submitCode", objectId: "safe", code: 2 }),
    JSON.stringify({ type: "useKey", objectId: "door", keyId: null }),
    JSON.stringify({ type: "insertPiece", objectId: "socket" }),
  ]) assert.equal(decodeClientMessage(raw), undefined, raw);
});

test("rejects malformed and out-of-bounds puzzle controls", () => {
  for (const action of [
    null, [], { type: "unknown" }, { type: "select", choiceId: 0 }, { type: "append" },
    { type: "remove", itemId: "tile", slot: null }, { type: "place", itemId: "tile", slot: -1 },
    { type: "move", itemId: "tile", slot: 0, fromSlot: 32 },
    { type: "transform", pose: { x: 4, y: 1, turn: 4 } },
    { type: "transform", pose: { x: -0.5, y: 1, turn: 1 } },
    { type: "transform", pose: { x: 32, y: 1, turn: 1 } },
  ]) {
    const raw = JSON.stringify({ type: "puzzleAction", objectId: "station", action });
    assert.equal(decodeClientMessage(raw), undefined, raw);
  }
});

test("ignores extra fields and treats unknown type properties as unknown", () => {
  assert.deepEqual(decodeClientMessage('{"type":"start","extra":true}'), { type: "start" });
  assert.equal(decodeClientMessage('{"__proto__":{"type":"start"}}'), undefined);
});
