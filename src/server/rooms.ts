import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { OBJECT_TYPES, PLAYER_RADIUS } from "../shared/protocol.js";
import type { LockType, ObjectType, RoomInfo, RoomSize, Vec3 } from "../shared/protocol.js";

export interface Lock {
  kind: "lock";
  id: string;
  starting: boolean;
  requiredClues: string[];
  mechanism: { type: "code-lock"; code: string } | { type: Exclude<LockType, "code-lock"> };
  reveals?: string;
  completesRoom: boolean;
}

interface Clue {
  kind: "clue";
  starting: boolean;
  content: string;
}

interface Key {
  kind: "key";
  insideObjectId: string;
}

export interface RoomObject {
  id: string;
  type: ObjectType;
  position: Vec3;
  rotation: Vec3;
  canBePickedUp?: boolean;
  logic?: Lock | Clue | Key;
}

export interface RoomDefinition extends RoomInfo {
  spawns: Vec3[];
  objects: RoomObject[];
}

type Fields = Record<string, unknown>;

function fields(value: unknown, label: string): Fields {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Fields;
}

function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} must be a nonempty string`);
  return value;
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${label} must be true or false`);
  return value;
}

function dimension(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a positive number`);
  }
  return value;
}

function vector(value: unknown, label: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new Error(`${label} must contain three finite numbers`);
  }
  return value as Vec3;
}

function inside([x, y, z]: Vec3, size: RoomSize): boolean {
  return x >= 0 && x <= size.width && y >= 0 && y <= size.height && z >= 0 && z <= size.depth;
}

function readLogic(raw: unknown, type: ObjectType, label: string): RoomObject["logic"] {
  if (raw === undefined) return;
  const logic = fields(raw, label);
  if (type === "document" || type === "surface-marking") {
    return {
      kind: "clue",
      starting: boolean(logic.starting, `${label}.starting`),
      content: string(logic.content, `${label}.content`),
    };
  }
  if (type === "key") {
    return logic.insideObjectId === undefined
      ? undefined
      : { kind: "key", insideObjectId: string(logic.insideObjectId, `${label}.insideObjectId`) };
  }
  if (type === "puzzle-piece") throw new Error(`${label} is unsupported on a puzzle piece`);
  const mechanism = fields(logic.mechanism, `${label}.mechanism`);
  let parsedMechanism: Lock["mechanism"];
  if (mechanism.type === "code-lock") {
    const code = string(mechanism.code, `${label}.mechanism.code`);
    if (!/^\d+$/.test(code)) throw new Error(`${label}.mechanism.code must contain only digits`);
    parsedMechanism = { type: "code-lock", code };
  } else if (mechanism.type === "key-lock" || mechanism.type === "item-socket") {
    parsedMechanism = { type: mechanism.type };
  } else {
    throw new Error(`${label}.mechanism.type must be code-lock, key-lock, or item-socket`);
  }
  return {
    kind: "lock",
    id: string(logic.id, `${label}.id`),
    starting: boolean(logic.starting, `${label}.starting`),
    requiredClues: list(logic.requiredClues, `${label}.requiredClues`).map((id) => string(id, "clue ID")),
    mechanism: parsedMechanism,
    reveals: logic.reveals === undefined ? undefined : string(logic.reveals, `${label}.reveals`),
    completesRoom: logic.completesRoom === undefined ? false : boolean(logic.completesRoom, `${label}.completesRoom`),
  };
}

function readObject(raw: unknown, size: RoomSize): RoomObject {
  const item = fields(raw, "room object");
  const id = string(item.id, "object ID");
  const type = OBJECT_TYPES.find((possible) => possible === item.type);
  if (!type) throw new Error(`${id} has an unknown object type`);
  const location = fields(item.location, `${id}.location`);
  const position = vector(location.position, `${id}.position`);
  if (!inside(position, size)) throw new Error(`${id} lies outside the room`);
  return {
    id,
    type,
    position,
    rotation: location.rotation === undefined ? [0, 0, 0] : vector(location.rotation, `${id}.rotation`),
    canBePickedUp: item.canBePickedUp === undefined ? undefined : boolean(item.canBePickedUp, `${id}.canBePickedUp`),
    logic: readLogic(item.logic, type, `${id}.logic`),
  };
}

function validateReferences(room: RoomDefinition): void {
  const objects = new Map<string, RoomObject>();
  const puzzleIds = new Set<string>();
  for (const object of room.objects) {
    if (objects.has(object.id)) throw new Error(`duplicate object ID ${object.id}`);
    objects.set(object.id, object);
    if (object.logic?.kind === "lock") {
      if (puzzleIds.has(object.logic.id)) throw new Error(`duplicate puzzle ID ${object.logic.id}`);
      puzzleIds.add(object.logic.id);
    }
  }
  for (const puzzleId of puzzleIds) {
    if (objects.has(puzzleId)) throw new Error(`puzzle ID ${puzzleId} is also an object ID`);
  }
  const assignedKeys = new Set<string>();
  const assignedPieces = new Set<string>();
  for (const object of room.objects) {
    const logic = object.logic;
    if (logic?.kind === "key" && objects.get(logic.insideObjectId)?.logic?.kind !== "lock") {
      throw new Error(`${object.id} must be inside an object that opens`);
    }
    if (logic?.kind !== "lock") continue;
    const { requiredClues, mechanism, reveals } = logic;
    if (mechanism.type === "code-lock") {
      if (requiredClues.length < 1 || requiredClues.some((id) => objects.get(id)?.logic?.kind !== "clue")) {
        throw new Error(`${logic.id} must reference at least one document or surface marking`);
      }
    } else if (mechanism.type === "key-lock") {
      const [keyId] = requiredClues;
      if (requiredClues.length !== 1 || objects.get(keyId)?.type !== "key") {
        throw new Error(`${logic.id} must reference exactly one key`);
      }
      if (assignedKeys.has(keyId)) throw new Error(`key ${keyId} belongs to more than one lock`);
      assignedKeys.add(keyId);
    } else {
      const [pieceId] = requiredClues;
      const piece = objects.get(pieceId);
      if (requiredClues.length !== 1 || piece?.type !== "puzzle-piece" || piece.canBePickedUp === false) {
        throw new Error(`${logic.id} must reference exactly one collectible puzzle piece`);
      }
      if (assignedPieces.has(pieceId)) throw new Error(`puzzle piece ${pieceId} belongs to more than one socket`);
      assignedPieces.add(pieceId);
    }
    if (reveals && !puzzleIds.has(reveals) && objects.get(reveals)?.logic?.kind !== "clue") {
      throw new Error(`${logic.id} reveals an unknown puzzle or clue ${reveals}`);
    }
  }
}

export function readRoom(raw: unknown): RoomDefinition {
  const data = fields(raw, "room");
  const id = string(data.id, "room ID");
  const rawSize = fields(data.size, "size");
  const size = {
    width: dimension(rawSize.width, "size.width"),
    depth: dimension(rawSize.depth, "size.depth"),
    height: dimension(rawSize.height, "size.height"),
  };
  const spawns = list(data.spawns, "spawns").map((rawSpawn) => {
    const position = vector(fields(rawSpawn, "spawn").position, "spawn.position");
    const [x, y, z] = position;
    if (y !== 0 || x < PLAYER_RADIUS || x > size.width - PLAYER_RADIUS ||
        z < PLAYER_RADIUS || z > size.depth - PLAYER_RADIUS) {
      throw new Error("spawn must fit on the room floor");
    }
    return position;
  });
  if (spawns.length === 0) throw new Error("room must have at least one spawn");
  const objects = list(data.objects, "objects").map((item) => readObject(item, size));
  const room: RoomDefinition = { id, size, spawns, objects };
  if (data.durationSeconds !== undefined) {
    const duration = dimension(data.durationSeconds, "durationSeconds");
    if (!Number.isSafeInteger(duration) || !Number.isSafeInteger(Date.now() + duration * 1000)) {
      throw new Error("durationSeconds must be a whole number within the supported timer range");
    }
    room.durationSeconds = duration;
  }
  validateReferences(room);
  return room;
}

export function loadRooms(directory: string): Map<string, RoomDefinition> {
  const rooms = new Map<string, RoomDefinition>();
  const files = readdirSync(directory, { withFileTypes: true }).filter((file) => file.isFile() && file.name.endsWith(".json"));
  for (const file of files.sort((a, b) => a.name.localeCompare(b.name))) {
    try {
      const definitions = list(JSON.parse(readFileSync(join(directory, file.name), "utf8")), "room file");
      for (const [index, definition] of definitions.entries()) {
        try {
          const room = readRoom(definition);
          if (rooms.has(room.id)) throw new Error(`duplicate room ID ${room.id}`);
          rooms.set(room.id, room);
        } catch (error) {
          console.warn(`${file.name}, room ${index + 1}: ${String(error)}`);
        }
      }
    } catch (error) {
      console.warn(`${file.name}: ${String(error)}`);
    }
  }
  return rooms;
}
