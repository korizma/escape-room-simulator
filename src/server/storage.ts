import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { OBJECT_TYPES } from "../shared/protocol.js";
import { readAppearance } from "./object-catalog.js";
import { installedItems, startProgress } from "./puzzles.js";
import type { Progress, PuzzleProgress } from "./puzzles.js";
import { overlayAligned, overlayFits, readLock, readOverlayPose, readRoomMetadata, readRoomObjectClues, validateReferences } from "./rooms.js";
import type { RoomDefinition } from "./rooms.js";

export interface SavedSession {
  code: string;
  room: RoomDefinition;
  progress: Progress;
}

export interface Participant {
  id: string;
  code: string;
  name: string;
  seat: number;
}

interface IssuedParticipant {
  participant: Participant;
  token: string;
}

const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function joinCode(): string {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const SESSION_JSON_VERSION = 1;

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Malformed saved ${label}: expected an object`);
  return value as Record<string, unknown>;
}

function strings(value: unknown, label: string): asserts value is string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) throw new Error(`Malformed saved ${label}: expected strings`);
}

function vector(value: unknown, label: string): void {
  if (!Array.isArray(value) || value.length !== 3 || !value.every((item) => typeof item === "number" && Number.isFinite(item))) {
    throw new Error(`Malformed saved ${label}: expected three finite numbers`);
  }
}

function versioned(value: unknown, label: string): Record<string, unknown> {
  const data = record(value, label);
  const version = data.__version;
  if (version !== undefined && version !== SESSION_JSON_VERSION) throw new Error(`Unsupported saved ${label} version: ${String(version)}`);
  return data;
}

function decodeRoom(value: unknown): RoomDefinition {
  const data = versioned(value, "room");
  const { __version: _version, ...room } = data;
  if (typeof room.id !== "string" || !room.size || typeof room.size !== "object") throw new Error("Malformed saved room: missing identity or size");
  readRoomMetadata(room);
  const size = record(room.size, "room size");
  for (const dimension of ["width", "depth", "height"]) {
    if (typeof size[dimension] !== "number" || !Number.isFinite(size[dimension]) || size[dimension] <= 0) throw new Error(`Malformed saved room: invalid size.${dimension}`);
  }
  if (!Array.isArray(room.objects) || !Array.isArray(room.spawns) || room.spawns.length === 0) throw new Error("Malformed saved room: missing objects or spawns");
  if (room.durationSeconds !== undefined && (typeof room.durationSeconds !== "number" || !Number.isSafeInteger(room.durationSeconds) || room.durationSeconds <= 0)) {
    throw new Error("Malformed saved room: durationSeconds must be a positive integer");
  }
  room.spawns.forEach((spawn, index) => vector(spawn, `room spawns[${index}]`));
  room.objects.forEach((item, index) => {
    const object = record(item, `room objects[${index}]`);
    const type = OBJECT_TYPES.find((type) => type === object.type);
    if (typeof object.id !== "string" || !type) throw new Error(`Malformed saved room: invalid object ${index}`);
    readRoomObjectClues(object, `saved room objects[${index}]`);
    vector(object.position, `room objects[${index}].position`);
    vector(object.rotation, `room objects[${index}].rotation`);
    if (object.appearance !== undefined) readAppearance(object.appearance, undefined, type, `saved room objects[${index}].appearance`);
    if (object.lockMount !== undefined) {
      const mount = record(object.lockMount, `room objects[${index}].lockMount`);
      vector(mount.position, `room objects[${index}].lockMount.position`);
      if (mount.rotation !== undefined) vector(mount.rotation, `room objects[${index}].lockMount.rotation`);
    }
    if (object.logic !== undefined) {
      const logic = record(object.logic, `room objects[${index}].logic`);
      if (logic.kind === "lock") {
        if (typeof logic.completesRoom !== "boolean") throw new Error("Malformed saved room: invalid lock logic");
        readLock(logic, `saved room objects[${index}].logic`);
      } else if (logic.kind === "clue") {
        if (typeof logic.starting !== "boolean" || typeof logic.content !== "string") throw new Error("Malformed saved room: invalid clue logic");
      } else if (logic.kind !== "key" || typeof logic.insideObjectId !== "string") {
        throw new Error("Malformed saved room: invalid object logic");
      }
    }
  });
  const definition = room as unknown as RoomDefinition;
  validateReferences(definition);
  return definition;
}

function validatePuzzleProgress(raw: unknown, room: RoomDefinition, progress: Progress): void {
  const states = record(raw, "progress.mechanisms");
  const installed = new Set<string>();
  for (const [lockId, entry] of Object.entries(states)) {
    const state = record(entry, `progress.mechanisms.${lockId}`);
    const lock = room.objects.find(({ logic }) => logic?.kind === "lock" && logic.id === lockId)?.logic;
    const mechanism = lock?.kind === "lock" ? lock.mechanism : undefined;
    const solved = progress.solved.includes(lockId);
    const invalid = () => new Error(`Malformed saved progress: invalid state for ${lockId}`);
    if (!mechanism || state.type !== mechanism.type) throw invalid();
    switch (mechanism.type) {
      case "visual-match":
        if (typeof state.selected !== "string" || !mechanism.choices.includes(state.selected) ||
            (solved && state.selected !== mechanism.answer)) throw invalid();
        break;
      case "overlay-align": {
        const pose = readOverlayPose(state.pose, `saved progress.mechanisms.${lockId}.pose`);
        if (!overlayFits(mechanism, pose) || (state.itemId !== undefined && state.itemId !== mechanism.itemId) ||
            (solved && (!state.itemId || !overlayAligned(mechanism, pose)))) throw invalid();
        break;
      }
      case "symbol-sequence":
        strings(state.entries, `progress.mechanisms.${lockId}.entries`);
        if (state.entries.length > mechanism.answer.length || state.entries.some((id) => !mechanism.symbols.some((symbol) => symbol.id === id))) throw invalid();
        if (solved && (state.entries.length !== mechanism.answer.length || state.entries.some((id, index) => id !== mechanism.answer[index]))) throw invalid();
        break;
      case "ordered-sockets":
        if (!Array.isArray(state.slots) || state.slots.length !== mechanism.answer.length ||
            state.slots.some((id, index) => (id !== null && (typeof id !== "string" || !mechanism.items.includes(id))) ||
              (solved && id !== mechanism.answer[index]))) throw invalid();
        break;
      default:
        throw invalid();
    }
    for (const itemId of installedItems(state as unknown as PuzzleProgress)) {
      if (!itemId) continue;
      if (installed.has(itemId) || progress.held.some(({ objectId }) => objectId === itemId) ||
          progress.dropped?.some(({ objectId }) => objectId === itemId)) {
        throw new Error(`Malformed saved progress: item ${itemId} has more than one location`);
      }
      installed.add(itemId);
    }
  }
}

function decodeProgress(value: unknown, room: RoomDefinition): Progress {
  const data = versioned(value, "progress");
  const { __version: _version, ...progress } = data;
  if (typeof progress.complete !== "boolean") {
    throw new Error("Malformed saved progress: required fields are missing or invalid");
  }
  strings(progress.available, "progress.available");
  strings(progress.solved, "progress.solved");
  strings(progress.usedKeys, "progress.usedKeys");
  if (!Array.isArray(progress.held) || !progress.held.every((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
    const held = entry as Record<string, unknown>;
    return typeof held.objectId === "string" && typeof held.playerId === "string";
  })) throw new Error("Malformed saved progress: held entries must identify an object and player");
  if (progress.dropped !== undefined && (!Array.isArray(progress.dropped) || !progress.dropped.every((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
    const dropped = entry as Record<string, unknown>;
    return typeof dropped.objectId === "string" && Array.isArray(dropped.position) && dropped.position.length === 3 &&
      dropped.position.every((n) => typeof n === "number" && Number.isFinite(n)) && Array.isArray(dropped.rotation) &&
      dropped.rotation.length === 3 && dropped.rotation.every((n) => typeof n === "number" && Number.isFinite(n));
  }))) throw new Error("Malformed saved progress: dropped entries must include object poses");
  if (progress.deadlineAt !== undefined && (typeof progress.deadlineAt !== "number" || !Number.isFinite(progress.deadlineAt))) throw new Error("Malformed saved progress: deadlineAt must be finite");
  if (progress.expired !== undefined && typeof progress.expired !== "boolean") throw new Error("Malformed saved progress: expired must be boolean");
  const inspected = progress.inspected ?? [];
  strings(inspected, "progress.inspected");
  if (progress.details !== undefined) {
    strings(progress.details, "progress.details");
    if (progress.details.some((id) => !inspected.includes(id) || !room.objects.find((object) => object.id === id)?.detail)) {
      throw new Error("Malformed saved progress: detail discoveries must reference inspected detail artwork");
    }
  }
  const decoded = { ...progress, inspected } as unknown as Progress;
  if (progress.mechanisms !== undefined) validatePuzzleProgress(progress.mechanisms, room, decoded);
  return decoded;
}

function encodeRoom(room: RoomDefinition): string {
  return JSON.stringify({ ...room, __version: SESSION_JSON_VERSION });
}

function encodeProgress(progress: Progress): string {
  return JSON.stringify({ ...progress, __version: SESSION_JSON_VERSION });
}

function parseJson(value: unknown, label: string): unknown {
  try { return JSON.parse(String(value)) as unknown; }
  catch (error) { throw new Error(`Malformed saved ${label} JSON`, { cause: error }); }
}

export class SessionStore {
  private db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS sessions (
        code TEXT PRIMARY KEY,
        room TEXT NOT NULL,
        progress TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL REFERENCES sessions(code),
        name TEXT NOT NULL,
        seat INTEGER NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        UNIQUE (code, seat)
      );
    `);
    // Decode first, then update in one transaction so unsupported data is never partially rewritten.
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const rows = this.db.prepare("SELECT code, room, progress FROM sessions").all();
      const update = this.db.prepare("UPDATE sessions SET room = ?, progress = ? WHERE code = ?");
      for (const row of rows) {
        const rawRoom = parseJson(row.room, "room");
        const rawProgress = parseJson(row.progress, "progress");
        const roomData = versioned(rawRoom, "room");
        const progressData = versioned(rawProgress, "progress");
        const room = decodeRoom(rawRoom);
        const progress = decodeProgress(rawProgress, room);
        // Startup ownership recovery is separate from shape migration; both preserve dropped poses.
        const needsMigration = roomData.__version === undefined || progressData.__version === undefined || progressData.inspected === undefined;
        const hasStaleHolders = progress.held.length > 0;
        if (hasStaleHolders) progress.held = [];
        if (needsMigration || hasStaleHolders) update.run(encodeRoom(room), encodeProgress(progress), row.code);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      this.db.close();
      throw error;
    }
  }

  create(room: RoomDefinition, name: string): SavedSession & IssuedParticipant {
    return this.transaction(() => {
      const progress = startProgress(room);
      const insert = this.db.prepare("INSERT INTO sessions (code, room, progress) VALUES (?, ?, ?) ON CONFLICT (code) DO NOTHING");
      const serializedRoom = encodeRoom(room);
      const serializedProgress = encodeProgress(progress);
      let code: string;
      do {
        code = joinCode();
      } while (insert.run(code, serializedRoom, serializedProgress).changes === 0);
      return { code, room, progress, ...this.addParticipant(code, name, 0) };
    });
  }

  get(code: string): SavedSession | undefined {
    const row = this.db.prepare("SELECT room, progress FROM sessions WHERE code = ?").get(code);
    if (!row) return;
    const room = decodeRoom(parseJson(row.room, "room"));
    const progress = decodeProgress(parseJson(row.progress, "progress"), room);
    return { code, room, progress };
  }

  join(code: string, name: string, capacity: number): IssuedParticipant | undefined {
    return this.transaction(() => {
      const rows = this.db.prepare("SELECT seat FROM participants WHERE code = ? ORDER BY seat").all(code);
      if (rows.length >= capacity) return;
      const seats = new Set(rows.map(({ seat }) => Number(seat)));
      let seat = 0;
      while (seats.has(seat)) seat++;
      return this.addParticipant(code, name, seat);
    });
  }

  resume(token: string): Participant | undefined {
    const row = this.db.prepare("SELECT id, code, name, seat FROM participants WHERE token_hash = ?").get(digest(token));
    if (!row) return;
    return { id: String(row.id), code: String(row.code), name: String(row.name), seat: Number(row.seat) };
  }

  deleteOwnedSession(token: string): string | undefined {
    return this.transaction(() => {
      const participant = this.resume(token);
      if (participant?.seat !== 0) return;
      const { code } = participant;
      this.db.prepare("DELETE FROM participants WHERE code = ?").run(code);
      this.db.prepare("DELETE FROM sessions WHERE code = ?").run(code);
      return code;
    });
  }

  save(code: string, progress: Progress): void {
    this.db.prepare("UPDATE sessions SET progress = ? WHERE code = ?").run(encodeProgress(progress), code);
  }

  close(): void {
    this.db.close();
  }

  private addParticipant(code: string, name: string, seat: number): IssuedParticipant {
    const id = randomUUID();
    const token = randomBytes(24).toString("base64url");
    this.db.prepare("INSERT INTO participants (id, code, name, seat, token_hash) VALUES (?, ?, ?, ?, ?)")
      .run(id, code, name, seat, digest(token));
    return { participant: { id, code, name, seat }, token };
  }

  private transaction<T>(write: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = write();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}
