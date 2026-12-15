import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { OBJECT_TYPES, PLAYER_RADIUS } from "../shared/protocol.js";
import type { LockType, ObjectType, RoomInfo, RoomSize, Vec3 } from "../shared/protocol.js";
import { DEFAULT_OBJECT_TEMPLATES, getDefaultAppearance, getObjectSize, isSolidObject } from "../shared/object-catalog.js";
import type { ObjectAnchor, ObjectAppearance, ObjectTemplate } from "../shared/object-catalog.js";
import { DEFAULT_CATALOG, loadCatalog, readAppearance } from "./object-catalog.js";
import type { ObjectCatalog } from "./object-catalog.js";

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
  template?: string;
  appearance?: ObjectAppearance;
  insideObjectId?: string;
  lockMount?: ObjectAnchor;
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

function readObject(raw: unknown, catalog: ObjectCatalog): RoomObject {
  const item = fields(raw, "room object");
  const id = string(item.id, "object ID");
  const templateId = item.template === undefined ? undefined : string(item.template, `${id}.template`);
  const template = templateId === undefined ? undefined : catalog.objects.get(templateId);
  if (templateId && !template) throw new Error(`${id} references unknown object template ${templateId}`);
  const type = OBJECT_TYPES.find((possible) => possible === (item.type ?? template?.type));
  if (!type) throw new Error(`${id} has an unknown object type`);
  if (template && template.type !== type) throw new Error(`${id}.type conflicts with its template`);
  if (item.lock !== undefined && item.logic !== undefined) throw new Error(`${id} cannot define both lock and logic`);
  let rawLogic = item.logic;
  if (item.lock !== undefined) {
    if (!["prop", "safe", "door"].includes(type)) throw new Error(`${id} cannot have a lock`);
    const lock = fields(item.lock, `${id}.lock`);
    const preset = catalog.locks.get(string(lock.template, `${id}.lock.template`));
    if (!preset) throw new Error(`${id} references unknown lock template ${String(lock.template)}`);
    rawLogic = {
      id: lock.id ?? `open-${id}`, starting: lock.starting ?? true, requiredClues: lock.clues,
      mechanism: { type: preset.type, ...(preset.type === "code-lock" ? { code: lock.code } : {}) },
      reveals: lock.reveals, completesRoom: lock.completesRoom,
    };
  }
  const object: RoomObject = {
    id,
    type,
    position: [0, 0, 0], rotation: [0, 0, 0],
    canBePickedUp: item.canBePickedUp === undefined ? template?.canBePickedUp : boolean(item.canBePickedUp, `${id}.canBePickedUp`),
    logic: readLogic(rawLogic, type, `${id}.logic`),
  };
  if (template) object.template = template.id;
  if (template || item.appearance !== undefined) object.appearance = readAppearance(item.appearance, template?.appearance ?? getDefaultAppearance(type), type, `${id}.appearance`);
  if (item.insideObjectId !== undefined) object.insideObjectId = string(item.insideObjectId, `${id}.insideObjectId`);
  return object;
}

/** Fixed-axis X, then Y, then Z, matching the client ZYX Euler order. */
function matrix([x, y, z]: Vec3): number[] {
  const [sx, sy, sz] = [x, y, z].map((angle) => Math.sin(angle * Math.PI / 180));
  const [cx, cy, cz] = [x, y, z].map((angle) => Math.cos(angle * Math.PI / 180));
  return [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx];
}

function multiply(a: number[], b: number[]): number[] {
  return Array.from({ length: 9 }, (_, index) => {
    const row = Math.floor(index / 3), column = index % 3;
    return a[row * 3] * b[column] + a[row * 3 + 1] * b[column + 3] + a[row * 3 + 2] * b[column + 6];
  });
}

function rotate(rotation: number[], position: Vec3): Vec3 {
  return [0, 1, 2].map((row) => rotation[row * 3] * position[0] + rotation[row * 3 + 1] * position[1] + rotation[row * 3 + 2] * position[2]) as Vec3;
}

function angles(m: number[]): Vec3 {
  const y = Math.asin(Math.max(-1, Math.min(1, -m[6])));
  const x = Math.abs(m[6]) < 0.9999999 ? Math.atan2(m[7], m[8]) : 0;
  const z = Math.abs(m[6]) < 0.9999999 ? Math.atan2(m[3], m[0]) : Math.atan2(-m[1], m[4]);
  return [x, y, z].map((value) => value * 180 / Math.PI) as Vec3;
}

function objectTemplate(object: RoomObject, catalog: ObjectCatalog): ObjectTemplate {
  return object.template ? catalog.objects.get(object.template)! : DEFAULT_OBJECT_TEMPLATES.find((template) => template.appearance.model === getDefaultAppearance(object.type).model)!;
}

function resolveLocations(rawObjects: unknown[], objects: RoomObject[], size: RoomSize, catalog: ObjectCatalog): void {
  const lookup = new Map(objects.map((object, index) => [object.id, { object, raw: fields(rawObjects[index], object.id) }]));
  if (lookup.size !== objects.length) throw new Error("duplicate object ID");
  const resolved = new Set<string>(), resolving = new Set<string>();
  function resolve(id: string): RoomObject {
    const entry = lookup.get(id);
    if (!entry) throw new Error(`unknown placement parent ${id}`);
    const { object, raw } = entry;
    if (resolved.has(id)) return object;
    if (resolving.has(id)) throw new Error(`object placement cycle at ${id}`);
    resolving.add(id);
    const location = fields(raw.location, `${id}.location`);
    if (location.on !== undefined) {
      if (location.position !== undefined) throw new Error(`${id}.location cannot combine position and on`);
      const parent = resolve(string(location.on, `${id}.location.on`));
      const template = objectTemplate(parent, catalog);
      const anchorId = string(location.anchor, `${id}.location.anchor`);
      const anchor = template.anchors[anchorId];
      if (!anchor || !Object.hasOwn(template.anchors, anchorId)) throw new Error(`${id} references unknown anchor ${anchorId} on ${parent.id}`);
      const offset: Vec3 = location.offset === undefined ? [0, 0, 0] : [...vector(location.offset, `${id}.location.offset`)];
      const anchorMatrix = matrix(anchor.rotation ?? [0, 0, 0]);
      const childRotation = location.rotation === undefined ? [0, 0, 0] as Vec3 : vector(location.rotation, `${id}.location.rotation`);
      if (anchor.surface) {
        const childSize = getObjectSize(object);
        const childMatrix = matrix(childRotation);
        const normalExtent = childSize.reduce((sum, value, axis) => sum + Math.abs(childMatrix[6 + axis]) * value / 2, 0);
        const normalCenter = isSolidObject(object) ? childMatrix[7] * childSize[1] / 2 : 0;
        offset[2] += normalExtent - normalCenter + 0.001;
      }
      const transformedOffset = rotate(anchorMatrix, offset);
      const local = anchor.position.map((value, axis) => value * (parent.appearance?.size[axis] ?? template.appearance.size[axis]) / template.appearance.size[axis] + transformedOffset[axis]) as Vec3;
      // A nonuniform size override may change which dimension determines the floor thickness.
      if (anchorId === "interior" && anchor.surface) local[1] = Math.max(local[1], Math.min(...getObjectSize(parent)) * 0.095 + transformedOffset[1]);
      const parentMatrix = matrix(parent.rotation);
      const world = rotate(parentMatrix, local);
      object.position = world.map((value, axis) => value + parent.position[axis]) as Vec3;
      object.rotation = angles(multiply(multiply(parentMatrix, anchorMatrix), matrix(childRotation)));
      if (anchorId === "interior") {
        if (object.insideObjectId && object.insideObjectId !== parent.id) throw new Error(`${id} has conflicting containers`);
        object.insideObjectId = parent.id;
      }
    } else {
      if (location.anchor !== undefined || location.offset !== undefined) throw new Error(`${id}.location.anchor and offset require on`);
      object.position = vector(location.position, `${id}.position`);
      object.rotation = location.rotation === undefined ? [0, 0, 0] : vector(location.rotation, `${id}.rotation`);
    }
    if (!inside(object.position, size)) throw new Error(`${id} lies outside the room`);
    resolving.delete(id); resolved.add(id);
    return object;
  }
  for (const object of objects) {
    resolve(object.id);
    if (object.logic?.kind === "lock") {
      const template = objectTemplate(object, catalog);
      const mount = template.anchors.lockMount;
      if (mount) {
        const size = getObjectSize(object);
        object.lockMount = {
          position: mount.position.map((value, axis) => value * size[axis] / template.appearance.size[axis]) as Vec3,
          ...(mount.rotation ? { rotation: [...mount.rotation] as Vec3 } : {}),
        };
      }
    }
  }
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
  // Explicit containment may be authored independently of location anchors.
  for (const object of room.objects) {
    const visited = new Set<string>([object.id]);
    let current: RoomObject | undefined = object;
    while (current) {
      const parentId: string | undefined = current.insideObjectId ?? (current.logic?.kind === "key" ? current.logic.insideObjectId : undefined);
      if (!parentId) break;
      if (visited.has(parentId)) throw new Error(`object containment cycle at ${parentId}`);
      visited.add(parentId);
      current = objects.get(parentId);
    }
  }
  for (const object of room.objects) {
    const logic = object.logic;
    if (object.insideObjectId !== undefined && objects.get(object.insideObjectId)?.logic?.kind !== "lock") {
      throw new Error(`${object.id} must be inside an object that opens`);
    }
    if (object.insideObjectId === object.id) throw new Error(`${object.id} cannot contain itself`);
    if (object.insideObjectId && logic?.kind === "key" && logic.insideObjectId !== object.insideObjectId) {
      throw new Error(`${object.id} has conflicting containers`);
    }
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

export function readRoom(raw: unknown, catalog: ObjectCatalog = DEFAULT_CATALOG): RoomDefinition {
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
  const rawObjects = list(data.objects, "objects");
  const objects = rawObjects.map((item) => readObject(item, catalog));
  resolveLocations(rawObjects, objects, size, catalog);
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

export function loadRooms(directory: string, catalogDirectory = join(directory, "..", "catalog")): Map<string, RoomDefinition> {
  const rooms = new Map<string, RoomDefinition>();
  const catalog = loadCatalog(catalogDirectory);
  const files = readdirSync(directory, { withFileTypes: true }).filter((file) => file.isFile() && file.name.endsWith(".json"));
  for (const file of files.sort((a, b) => a.name.localeCompare(b.name))) {
    try {
      const definitions = list(JSON.parse(readFileSync(join(directory, file.name), "utf8")), "room file");
      for (const [index, definition] of definitions.entries()) {
        try {
          const room = readRoom(definition, catalog);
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
