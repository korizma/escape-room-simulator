import assert from "node:assert/strict";
import test from "node:test";
import { decodeClientMessage } from "../src/server/client-message-decoder.js";

test("decodes every client message variant", () => {
  const cases = [
    { type: "create", roomId: "room", name: "Ada" },
    { type: "join", code: "abcd", name: "Ada" },
    { type: "resume", token: "anything" },
    { type: "recentSessionHosts", tokens: ["a".repeat(32)] },
    { type: "deleteSession", token: "a".repeat(32) },
    { type: "start" },
    { type: "move", position: [1, 2, 3], yaw: 1.5 },
    { type: "inspect", objectId: "box" },
    { type: "pickUpItem", objectId: "key" },
    { type: "dropItem", objectId: "key" },
    { type: "submitCode", objectId: "safe", code: "1234" },
    { type: "useKey", objectId: "door", keyId: "key" },
    { type: "insertPiece", objectId: "socket", itemId: "piece" },
  ] as const;
  for (const message of cases) {
    assert.deepEqual(decodeClientMessage(JSON.stringify(message)), message);
  }
});

test("rejects malformed messages while preserving field rules", () => {
  for (const raw of ["{", "null", "[]", "1", "{}", JSON.stringify({ type: "missing" }),
    JSON.stringify({ type: "create", roomId: 1, name: "Ada" }),
    JSON.stringify({ type: "join", code: "A", name: null }),
    JSON.stringify({ type: "resume", token: 3 }),
    JSON.stringify({ type: "deleteSession", token: "bad" }),
    JSON.stringify({ type: "recentSessionHosts", tokens: ["bad"] }),
    JSON.stringify({ type: "recentSessionHosts", tokens: Array(101).fill("a".repeat(32)) }),
    JSON.stringify({ type: "move", position: [0, 1], yaw: 0 }),
    JSON.stringify({ type: "move", position: [0, Infinity, 0], yaw: 0 }),
    JSON.stringify({ type: "move", position: [0, 1, 0], yaw: NaN }),
    JSON.stringify({ type: "inspect", objectId: 1 }),
    JSON.stringify({ type: "submitCode", objectId: "safe", code: 2 }),
    JSON.stringify({ type: "useKey", objectId: "door", keyId: null }),
    JSON.stringify({ type: "insertPiece", objectId: "socket" }),
  ]) assert.equal(decodeClientMessage(raw), undefined, raw);
});

test("ignores extra fields and treats unknown type properties as unknown", () => {
  assert.deepEqual(decodeClientMessage('{"type":"start","extra":true}'), { type: "start" });
  assert.equal(decodeClientMessage('{"__proto__":{"type":"start"}}'), undefined);
});
