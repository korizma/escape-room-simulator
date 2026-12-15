import assert from "node:assert/strict";
import test from "node:test";
import { interact, startProgress, viewState } from "../src/server/puzzles.js";
import { readRoom } from "../src/server/rooms.js";
import { Sessions } from "../src/server/sessions.js";
import { SessionStore } from "../src/server/storage.js";
import { INVENTORY_SLOT_COUNT } from "../src/shared/protocol.js";
import type { ClientMessage, PuzzleAction, ServerMessage, Vec3 } from "../src/shared/protocol.js";

const origin: Vec3 = [2, 0, 2];
const mechanism = {
  tray: { type: "visual-match", choices: ["moon-card", "crown-card"], answer: "moon-card", requiresDetail: "tray" },
  board: {
    type: "overlay-align", itemId: "tracing-sheet", grid: [9, 7], sheet: [4, 4], initial: { x: 0, y: 0, turn: 0 },
    registrations: [{ hole: [0, 0], stud: [4, 1] }, { hole: [2, 0], stud: [4, 3] }, { hole: [0, 3], stud: [1, 1] }],
  },
  telegraph: {
    type: "symbol-sequence", symbols: [{ id: "bridge", label: "Bridge", pulses: ".-" }, { id: "station", label: "Station", pulses: "--" }],
    signal: [".-", "--"], answer: ["bridge", "station"],
  },
  box: { type: "ordered-sockets", items: ["moon", "crown"], answer: ["moon", "crown"] },
};

function visual(name: string) {
  return { src: `/room-assets/fixture/${name}.svg`, label: name };
}

function lock(id: string, mechanism: Record<string, unknown>, options: Record<string, unknown> = {}) {
  return { id, starting: true, requiredClues: [], mechanism, ...options };
}

function roomInput() {
  const object = (id: string, properties: Record<string, unknown> = {}) => ({ id, type: "prop", location: { position: origin }, ...properties });
  return {
    id: "fixture", durationSeconds: 2400, title: "Fixture study", brief: "Recover a record.", completionMessage: "Record recovered.",
    size: { width: 8, depth: 8, height: 3 }, spawns: [{ position: origin }, { position: [3, 0, 2] }],
    objects: [
      object("lens", { canBePickedUp: true, tool: "magnifier" }),
      object("moon-card", { visual: visual("moon-card") }),
      object("crown-card", { visual: visual("crown-card") }),
      object("tray", { visual: visual("tray"), detail: visual("tray-detail"), logic: lock("match", mechanism.tray) }),
      object("tracing-sheet", { insideObjectId: "tray", canBePickedUp: true, visual: visual("tracing-sheet") }),
      object("board", { logic: lock("align", mechanism.board) }),
      object("telegraph", { logic: lock("decode", mechanism.telegraph) }),
      object("moon", { type: "puzzle-piece" }), object("crown", { type: "puzzle-piece" }),
      object("box", { logic: lock("open-box", mechanism.box, { requiresSolved: ["match", "align", "decode"], records: ["record"] }) }),
      object("record", { insideObjectId: "box", visual: visual("record") }),
      ...Array.from({ length: INVENTORY_SLOT_COUNT }, (_, index) => object(`held-${index}`, { canBePickedUp: true })),
    ],
  };
}

type RoomAction = Extract<ClientMessage, { objectId: string }>;

function fixture() {
  const room = readRoom(roomInput());
  let progress = startProgress(room);
  const receive = (action: RoomAction, player = "ada", position = origin) => {
    const outcome = interact(room, progress, player, position, action);
    if (!("error" in outcome) && outcome.progress) progress = outcome.progress;
    return outcome;
  };
  const accept = (action: RoomAction, player?: string) => {
    const outcome = receive(action, player);
    assert.ok(!("error" in outcome), "error" in outcome ? outcome.error : "");
    return outcome;
  };
  const sendPuzzle = (objectId: string, action: PuzzleAction, player?: string) => receive({ type: "puzzleAction", objectId, action }, player);
  const puzzle = (objectId: string, action: PuzzleAction, player?: string) => accept({ type: "puzzleAction", objectId, action }, player);
  const pick = (objectId: string, player?: string) => accept({ type: "pickUpItem", objectId }, player);
  return { room, receive, accept, sendPuzzle, puzzle, pick, progress: () => progress, view: (player = "ada") => viewState(room, progress, player) };
}

test("the room loader rejects unsafe images, broken puzzle references, and impossible puzzles", () => {
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["tray", { visual: { src: "https://example.com/image.svg", label: "Remote" } }, /local room asset/],
    ["tray", { detail: { src: "/room-assets/fixture/%2e%2e/detail.svg", label: "Traversal" } }, /local room asset/],
    ["lens", { canBePickedUp: false }, /collectible prop/],
    ["tray", { logic: lock("match", { ...mechanism.tray, requiresDetail: "missing" }) }, /detail artwork/],
    ["tray", { logic: lock("match", { ...mechanism.tray, answer: "missing" }) }, /must name a choice/],
    ["tray", { logic: lock("match", mechanism.tray, { requiresSolved: ["open-box"] }) }, /requiresSolved cycle/],
    ["box", { logic: lock("open-box", mechanism.box, { requiresSolved: ["missing"] }) }, /unknown puzzle/],
    ["box", { logic: lock("open-box", mechanism.box, { records: ["missing"] }) }, /unknown clue/],
    ["box", { logic: lock("open-box", { ...mechanism.box, answer: ["moon", "moon"] }) }, /duplicates/],
    ["board", { logic: lock("align", { ...mechanism.board, registrations: [{ hole: [0, 0], stud: [0, 0] }, { hole: [1, 0], stud: [2, 0] }] }) }, /cannot all align/],
    ["telegraph", { logic: lock("decode", { ...mechanism.telegraph, answer: ["station", "bridge"] }) }, /decode the signal/],
  ];
  for (const [id, properties, error] of cases) {
    const input = roomInput();
    Object.assign(input.objects.find((object) => object.id === id)!, properties);
    assert.throws(() => readRoom(input), error);
  }
});

test("magnification validates reach and ownership and upgrades one shared journal entry", () => {
  const f = fixture();
  const magnify = { type: "inspect", objectId: "tray", toolId: "lens" } as const;
  assert.ok(!JSON.stringify(f.view()).includes("tray-detail.svg"));
  assert.deepEqual(f.receive({ type: "pickUpItem", objectId: "tracing-sheet" }), { error: "That object is unavailable." });
  f.accept({ type: "inspect", objectId: "tray" });
  assert.deepEqual(f.view("watson").clues, [{ objectId: "tray", content: "tray", visual: visual("tray") }]);
  f.pick("lens");
  assert.deepEqual(f.receive(magnify, "watson"), { error: "Hold the magnifier first." });
  assert.deepEqual(f.receive(magnify, "ada", [7, 0, 7]), { error: "Move closer to interact." });
  assert.deepEqual(f.receive({ type: "puzzleAction", objectId: "tray", action: { type: "submit" } }, "ada", [7, 0, 7]), { error: "Move closer to interact." });
  const detail = f.accept(magnify);
  assert.ok("visual" in detail);
  assert.deepEqual(detail.visual, visual("tray-detail"));
  assert.deepEqual(f.view("watson").clues, [{ objectId: "tray", content: "tray-detail", visual: visual("tray-detail") }]);
  f.puzzle("tray", { type: "select", choiceId: "crown-card" });
  assert.ok("error" in f.sendPuzzle("tray", { type: "submit" }));
  assert.ok(!f.view().objects.some(({ id }) => id === "tracing-sheet"));
  f.puzzle("tray", { type: "select", choiceId: "moon-card" });
  f.puzzle("tray", { type: "submit" }, "watson");
  assert.ok(f.view().clues.some(({ objectId }) => objectId === "moon-card"));
  assert.ok(f.view().heldItems.some(({ id }) => id === "lens"));
});

test("overlay removal and reinstallation preserve legal transforms without duplicating the sheet", () => {
  const f = fixture();
  f.pick("lens");
  f.accept({ type: "inspect", objectId: "tray", toolId: "lens" });
  f.puzzle("tray", { type: "select", choiceId: "moon-card" });
  f.puzzle("tray", { type: "submit" });
  f.pick("tracing-sheet", "watson");
  assert.ok("error" in f.sendPuzzle("board", { type: "install", itemId: "tracing-sheet" }));
  f.puzzle("board", { type: "install", itemId: "tracing-sheet" }, "watson");
  assert.ok("error" in f.sendPuzzle("board", { type: "install", itemId: "tracing-sheet" }, "watson"));
  assert.ok("error" in f.sendPuzzle("board", { type: "transform", pose: { x: 0, y: 0, turn: 1 } }));
  assert.ok("error" in f.sendPuzzle("board", { type: "submit" }));
  const pose = { x: 4, y: 1, turn: 1 };
  f.puzzle("board", { type: "transform", pose });
  f.puzzle("board", { type: "remove", itemId: "tracing-sheet" });
  assert.ok("error" in f.sendPuzzle("board", { type: "remove", itemId: "tracing-sheet" }, "watson"));
  assert.equal(f.view().heldItems.filter(({ id }) => id === "tracing-sheet").length, 1);
  f.puzzle("board", { type: "install", itemId: "tracing-sheet" });
  f.puzzle("board", { type: "submit" });
  const board = f.view("watson").objects.find(({ id }) => id === "board");
  assert.ok(board?.open && board.puzzle?.type === "overlay-align" && board.puzzle.installed);
  assert.deepEqual(board.puzzle.pose, pose);
  assert.ok(!f.view().objects.some(({ id }) => id === "tracing-sheet"));
  assert.ok(!f.view().heldItems.some(({ id }) => id === "tracing-sheet"));
  assert.ok("error" in f.sendPuzzle("board", { type: "remove", itemId: "tracing-sheet" }));
});

test("competing socket actions preserve item ownership and latch submission checks all prerequisites", () => {
  const f = fixture();
  usePeers(f.room, (store, sessions, host, guest) => {
    const send = (peer: typeof host, message: ClientMessage) => sessions.receive(peer, JSON.stringify(message));
    const puzzle = (peer: typeof host, objectId: string, action: PuzzleAction) => send(peer, { type: "puzzleAction", objectId, action });
    const pick = (peer: typeof host, objectId: string) => send(peer, { type: "pickUpItem", objectId });
    send(host, { type: "create", roomId: f.room.id, name: "Ada", timed: false });
    const snapshot = host.messages.find((message) => message.type === "snapshot")!;
    assert.equal(snapshot.room.durationSeconds, undefined);
    assert.equal(snapshot.room.title, f.room.title);
    assert.equal(snapshot.room.completionMessage, f.room.completionMessage);
    send(guest, { type: "join", code: snapshot.code, name: "Watson" });
    pick(host, "moon");
    pick(guest, "crown");
    puzzle(host, "box", { type: "place", slot: 0, itemId: "moon" });
    puzzle(guest, "box", { type: "place", slot: 0, itemId: "crown" });
    assert.match(lastError(guest.messages), /occupied/);
    puzzle(guest, "box", { type: "place", slot: 1, itemId: "crown" });
    puzzle(host, "box", { type: "submit" });
    assert.match(lastError(host.messages), /related puzzles/);
    for (let index = 0; index < INVENTORY_SLOT_COUNT; index++) pick(guest, `held-${index}`);
    puzzle(guest, "box", { type: "remove", slot: 0, itemId: "moon" });
    assert.match(lastError(guest.messages), /inventory is full/);
    puzzle(host, "box", { type: "remove", slot: 1, itemId: "crown" });
    puzzle(guest, "box", { type: "move", fromSlot: 0, slot: 1, itemId: "moon" });
    puzzle(host, "box", { type: "place", slot: 0, itemId: "crown" });
    puzzle(host, "box", { type: "remove", slot: 0, itemId: "moon" });
    assert.match(lastError(host.messages), /no longer in this socket/);
    sessions.disconnect(host);
    const saved = store.get(snapshot.code)!;
    const state = viewState(saved.room, saved.progress, "latecomer");
    assert.ok(!state.objects.some(({ id }) => ["moon", "crown", "record"].includes(id)));
    const box = state.objects.find(({ id }) => id === "box");
    assert.ok(box?.puzzle?.type === "ordered-sockets");
    assert.deepEqual(box.puzzle.slots, ["crown", "moon"]);
    assert.ok(!JSON.stringify(box.puzzle).includes('"answer"'));
  });
});

function lastError(messages: ServerMessage[]): string {
  const message = messages.at(-1);
  assert.ok(message?.type === "error");
  return message.message;
}

function peer() {
  const messages: ServerMessage[] = [];
  return { messages, send: (message: ServerMessage) => messages.push(message), replace() {} };
}

function usePeers(room: ReturnType<typeof readRoom>, run: (store: SessionStore, sessions: Sessions, host: ReturnType<typeof peer>, guest: ReturnType<typeof peer>) => void) {
  const store = new SessionStore(":memory:");
  try {
    run(store, new Sessions(store, new Map([[room.id, room]])), peer(), peer());
  } finally {
    store.close();
  }
}
