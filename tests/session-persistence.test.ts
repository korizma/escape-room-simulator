import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SessionStore } from "../src/server/storage.js";
import { startProgress, viewState } from "../src/server/puzzles.js";
import { readRoom } from "../src/server/rooms.js";

function fixtureRoom() {
  return readRoom({ id: "persist", size: { width: 8, depth: 8, height: 3 }, spawns: [{ position: [1, 0, 1] }], objects: [
    { id: "cabinet", template: "wooden-cabinet", location: { position: [3, 0, 3] }, lock: { template: "numeric-keypad", code: "1234", clues: ["note"] } },
    { id: "key", template: "brass-key", location: { on: "cabinet", anchor: "interior" } },
    { id: "note", template: "loose-note", location: { on: "cabinet", anchor: "interior" }, logic: { starting: true, content: "1234" } },
  ] });
}

function tempDatabase(): { directory: string; path: string } {
  const directory = mkdtempSync(join(tmpdir(), "session-persistence-"));
  return { directory, path: join(directory, "sessions.sqlite") };
}

test("legacy unversioned progress gains inspected and version markers on load/save", () => {
  const { directory, path } = tempDatabase();
  const room = fixtureRoom();
  const { inspected: _inspected, ...oldShape } = startProgress(room);
  const legacyProgress = { ...oldShape, held: [{ objectId: "key", playerId: "gone" }], deadlineAt: 12345 };
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE sessions (code TEXT PRIMARY KEY, room TEXT NOT NULL, progress TEXT NOT NULL)");
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("LEGACY", JSON.stringify(room), JSON.stringify(legacyProgress));
  db.close();
  try {
    const store = new SessionStore(path);
    try {
      const loaded = store.get("LEGACY")!;
      assert.deepEqual(loaded.progress.inspected, []);
      assert.equal(loaded.progress.deadlineAt, 12345);
      store.save("LEGACY", loaded.progress);
      assert.deepEqual(store.get("LEGACY"), loaded);
      const check = new DatabaseSync(path);
      try {
        assert.equal(JSON.parse(String(check.prepare("SELECT progress FROM sessions WHERE code = ?").get("LEGACY")!.progress)).__version, 1);
        assert.equal(JSON.parse(String(check.prepare("SELECT room FROM sessions WHERE code = ?").get("LEGACY")!.room)).__version, 1);
      } finally { check.close(); }
    } finally { store.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

for (const wasDropped of [false, true]) test(`startup clears ownership and recovers a key at its ${wasDropped ? "dropped" : "authored"} pose`, () => {
  const { directory, path } = tempDatabase();
  const room = fixtureRoom();
  const progress = {
    ...startProgress(room), solved: ["open-cabinet"], held: [{ objectId: "key", playerId: "disconnected" }],
    dropped: wasDropped ? [{ objectId: "key", position: [6, 0.2, 5] as [number, number, number], rotation: [0, 90, 0] as [number, number, number] }] : undefined,
  };
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE sessions (code TEXT PRIMARY KEY, room TEXT NOT NULL, progress TEXT NOT NULL)");
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("OPENED", JSON.stringify(room), JSON.stringify(progress));
  db.close();
  try {
    const store = new SessionStore(path);
    try {
      const saved = store.get("OPENED")!;
      assert.deepEqual(saved.progress.held, []);
      assert.deepEqual(saved.progress.dropped, progress.dropped);
      const view = viewState(saved.room, saved.progress, "p");
      assert.deepEqual(view.objects.map(({ id }) => id), ["cabinet", "key", "note"]);
      assert.deepEqual(view.objects.find(({ id }) => id === "key")!.position, progress.dropped?.[0].position ?? room.objects[1].position);
    } finally { store.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("current version snapshots survive save and repeated startup without rewriting their JSON", () => {
  const { directory, path } = tempDatabase();
  let store = new SessionStore(path);
  try {
    const room = fixtureRoom();
    const session = store.create(room, "Host");
    const progress = { ...session.progress, inspected: ["note"], deadlineAt: 123456, expired: true };
    store.save(session.code, progress);
    const expected = store.get(session.code)!;
    // Later edits to authored definitions cannot affect the saved resolved snapshot.
    room.objects[0].position[0] = 7;
    room.objects[0].appearance!.colors.body = "#abcdef";
    store.close();
    const readRow = () => {
      const db = new DatabaseSync(path);
      try { return db.prepare("SELECT room, progress FROM sessions WHERE code = ?").get(session.code); }
      finally { db.close(); }
    };
    const before = readRow();
    store = new SessionStore(path);
    assert.deepEqual(store.get(session.code), expected);
    assert.deepEqual(readRow(), before);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("malformed saved shapes and future room versions fail before hydration or rewriting", () => {
  const room = fixtureRoom();
  const progress = startProgress(room);
  const cases = [
    { room: { ...room, __version: 99 }, progress },
    { room: { ...room, size: null }, progress },
    { room: { ...room, spawns: [] }, progress },
    { room: { ...room, durationSeconds: "soon" }, progress },
    { room: { ...room, objects: [null] }, progress },
    { room: { ...room, objects: [{ ...room.objects[0], logic: { kind: "lock" } }] }, progress },
    { room: { ...room, objects: [{ ...room.objects[0], appearance: {} }] }, progress },
    { room, progress: { ...progress, inspected: [{}] } },
    { room, progress: { ...progress, held: [null] } },
    { room, progress: { ...progress, dropped: [{ objectId: "key", position: [1, 2] }] } },
    { room, progress: { ...progress, deadlineAt: "later" } },
  ];
  for (const fixture of cases) {
    const { directory, path } = tempDatabase();
    const roomJson = JSON.stringify(fixture.room);
    const progressJson = JSON.stringify(fixture.progress);
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE sessions (code TEXT PRIMARY KEY, room TEXT NOT NULL, progress TEXT NOT NULL)");
    db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("BAD", roomJson, progressJson);
    db.close();
    try {
      assert.throws(() => new SessionStore(path));
      const check = new DatabaseSync(path);
      try {
        const row = check.prepare("SELECT room, progress FROM sessions WHERE code = 'BAD'").get()!;
        assert.equal(row.room, roomJson);
        assert.equal(row.progress, progressJson);
      } finally { check.close(); }
    } finally { rmSync(directory, { recursive: true, force: true }); }
  }
});

test("unsupported and malformed saved JSON fails without changing stored bytes", () => {
  for (const progressJson of ['{"__version":99}', "not json"]) {
    const { directory, path } = tempDatabase();
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE sessions (code TEXT PRIMARY KEY, room TEXT NOT NULL, progress TEXT NOT NULL)");
    const validProgress = JSON.stringify({ ...startProgress(fixtureRoom()), held: [{ objectId: "key", playerId: "stale" }] });
    const validRoom = JSON.stringify(fixtureRoom());
    db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("GOOD", validRoom, validProgress);
    db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("BAD", JSON.stringify(fixtureRoom()), progressJson);
    db.close();
    try {
      assert.throws(() => new SessionStore(path), /Unsupported saved progress version|Malformed saved progress JSON/);
      const check = new DatabaseSync(path);
      try {
        assert.equal(check.prepare("SELECT progress FROM sessions WHERE code = ?").get("BAD")!.progress, progressJson);
        assert.equal(check.prepare("SELECT room FROM sessions WHERE code = ?").get("GOOD")!.room, validRoom);
        assert.equal(check.prepare("SELECT progress FROM sessions WHERE code = ?").get("GOOD")!.progress, validProgress);
      }
      finally { check.close(); }
    } finally { rmSync(directory, { recursive: true, force: true }); }
  }
});
