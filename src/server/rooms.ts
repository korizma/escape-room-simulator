import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { OBJECT_TYPES, OVERLAY_ALIGNMENT_TOLERANCE, PLAYER_RADIUS, PUZZLE_INPUT_LIMIT, transformOverlayPoint } from "../shared/protocol.js";
import type { GridPoint, ObjectType, OverlayPose, OverlayRegistration, RoomInfo, RoomSize, SequenceSymbol, ToolCapability, Vec3, VisualClue } from "../shared/protocol.js";
import { DEFAULT_OBJECT_TEMPLATES, getDefaultAppearance, getObjectSize, isSolidObject } from "../shared/object-catalog.js";
import type { ObjectAnchor, ObjectAppearance, ObjectTemplate } from "../shared/object-catalog.js";
import { DEFAULT_CATALOG, loadCatalog, readAppearance } from "./object-catalog.js";
import type { ObjectCatalog } from "./object-catalog.js";

export interface Lock {
  kind: "lock";
  id: string;
  starting: boolean;
  requiredClues: string[];
  mechanism: LockMechanism;
  requiresSolved?: string[];
  reveals?: string;
  records?: string[];
  completesRoom: boolean;
}

export type OverlayMechanism = {
  type: "overlay-align";
  itemId: string;
  grid: GridPoint;
  sheet: GridPoint;
  initial: OverlayPose;
  registrations: OverlayRegistration[];
};

export type PuzzleMechanism =
  | { type: "visual-match"; choices: string[]; answer: string; requiresDetail?: string }
  | OverlayMechanism
  | { type: "symbol-sequence"; symbols: SequenceSymbol[]; signal: string[]; answer: string[] }
  | { type: "ordered-sockets"; items: string[]; answer: string[] };

type LockMechanism = { type: "code-lock"; code: string } | { type: "key-lock" | "item-socket" } | PuzzleMechanism;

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
  label?: string;
  visual?: VisualClue;
  detail?: VisualClue;
  tool?: ToolCapability;
  insideObjectId?: string;
  lockMount?: ObjectAnchor;
  logic?: Lock | Clue | Key;
}

export interface RoomDefinition extends RoomInfo {
  spawns: Vec3[];
  objects: RoomObject[];
}

export function roomInfo({ id, size, durationSeconds, title, brief, completionMessage }: RoomDefinition): RoomInfo {
  return { id, size, durationSeconds, title, brief, completionMessage };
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

export function readRoomMetadata(data: Fields): Pick<RoomInfo, "title" | "brief" | "completionMessage"> {
  const metadata: Pick<RoomInfo, "title" | "brief" | "completionMessage"> = {};
  for (const key of ["title", "brief", "completionMessage"] as const) {
    if (data[key] !== undefined) metadata[key] = string(data[key], key);
  }
  return metadata;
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

const roomVisualPath = /^\/room-assets\/[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_-]*\.(?:svg|png|webp|jpe?g)$/;

export function isRoomVisualSource(src: string): boolean {
  return roomVisualPath.test(src);
}

function readVisual(raw: unknown, label: string): VisualClue {
  const data = fields(raw, label);
  const src = string(data.src, `${label}.src`);
  if (!isRoomVisualSource(src)) throw new Error(`${label}.src must reference a local room asset image`);
  return { src, label: string(data.label, `${label}.label`) };
}

export function readRoomObjectClues(data: Fields, label: string): Pick<RoomObject, "label" | "visual" | "detail" | "tool"> {
  const clues: Pick<RoomObject, "label" | "visual" | "detail" | "tool"> = {};
  if (data.label !== undefined) clues.label = string(data.label, `${label}.label`);
  if (data.visual !== undefined) clues.visual = readVisual(data.visual, `${label}.visual`);
  if (data.detail !== undefined) clues.detail = readVisual(data.detail, `${label}.detail`);
  if (data.tool !== undefined) {
    if (data.tool !== "magnifier") throw new Error(`${label}.tool has an unknown capability`);
    clues.tool = data.tool;
  }
  return clues;
}

function strings(raw: unknown, label: string): string[] {
  return list(raw, label).map((value, index) => string(value, `${label}[${index}]`));
}

function unique<T>(values: T[], label: string): T[] {
  if (new Set(values).size !== values.length) throw new Error(`${label} must not contain duplicates`);
  return values;
}

function bounded<T>(values: T[], min: number, label: string): T[] {
  if (values.length < min || values.length > PUZZLE_INPUT_LIMIT) {
    throw new Error(`${label} must have between ${min} and ${PUZZLE_INPUT_LIMIT} entries`);
  }
  return values;
}

function integer(raw: unknown, min: number, max: number, label: string): number {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < min || raw > max) {
    throw new Error(`${label} must be a whole number from ${min} to ${max}`);
  }
  return raw;
}

function point(raw: unknown, min: number, [maxX, maxY]: GridPoint, label: string): GridPoint {
  const values = list(raw, label);
  if (values.length !== 2) throw new Error(`${label} must have two coordinates`);
  return [integer(values[0], min, maxX, `${label}[0]`), integer(values[1], min, maxY, `${label}[1]`)];
}

export function readOverlayPose(raw: unknown, label: string): OverlayPose {
  const pose = fields(raw, label);
  const coordinate = (value: unknown, field: string) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value >= PUZZLE_INPUT_LIMIT) {
      throw new Error(`${label}.${field} must be a finite number from 0 to less than ${PUZZLE_INPUT_LIMIT}`);
    }
    return value;
  };
  return {
    x: coordinate(pose.x, "x"),
    y: coordinate(pose.y, "y"),
    turn: integer(pose.turn, 0, 3, `${label}.turn`),
  };
}

export function overlayFits({ grid, sheet }: OverlayMechanism, pose: OverlayPose): boolean {
  if (!Number.isFinite(pose.x) || !Number.isFinite(pose.y) || !Number.isInteger(pose.turn) || pose.turn < 0 || pose.turn > 3) return false;
  const [columns, rows] = grid;
  const [width, height] = sheet;
  const corners: GridPoint[] = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]];
  return corners.every((corner) => {
    const [x, y] = transformOverlayPoint(corner, pose);
    return x >= 0 && x <= columns - 1 && y >= 0 && y <= rows - 1;
  });
}

export function overlayAligned({ registrations }: OverlayMechanism, pose: OverlayPose): boolean {
  return registrations.every(({ hole, stud }) => {
    const [x, y] = transformOverlayPoint(hole, pose);
    return Math.abs(x - stud[0]) <= OVERLAY_ALIGNMENT_TOLERANCE &&
      Math.abs(y - stud[1]) <= OVERLAY_ALIGNMENT_TOLERANCE;
  });
}

function readOverlay(mechanism: Fields, label: string): OverlayMechanism {
  const limit: GridPoint = [PUZZLE_INPUT_LIMIT, PUZZLE_INPUT_LIMIT];
  const grid = point(mechanism.grid, 2, limit, `${label}.grid`);
  const sheet = point(mechanism.sheet, 2, limit, `${label}.sheet`);
  const registrations = bounded(list(mechanism.registrations, `${label}.registrations`), 2, `${label}.registrations`).map((raw, index) => {
    const path = `${label}.registrations[${index}]`;
    const registration = fields(raw, path);
    return {
      hole: point(registration.hole, 0, [sheet[0] - 1, sheet[1] - 1], `${path}.hole`),
      stud: point(registration.stud, 0, [grid[0] - 1, grid[1] - 1], `${path}.stud`),
    };
  });
  unique(registrations.map(({ hole }) => hole.join(",")), `${label} registration holes`);
  unique(registrations.map(({ stud }) => stud.join(",")), `${label} registration studs`);
  const definition: OverlayMechanism = {
    type: "overlay-align", grid, sheet, registrations,
    itemId: string(mechanism.itemId, `${label}.itemId`),
    initial: readOverlayPose(mechanism.initial, `${label}.initial`),
  };
  if (!overlayFits(definition, definition.initial)) throw new Error(`${label}.initial must fit the grid`);
  const [{ hole, stud }] = registrations;
  const solvable = [0, 1, 2, 3].some((turn) => {
    const [x, y] = transformOverlayPoint(hole, { x: 0, y: 0, turn });
    const pose = { x: stud[0] - x, y: stud[1] - y, turn };
    return overlayFits(definition, pose) && overlayAligned(definition, pose);
  });
  if (!solvable) throw new Error(`${label} registration holes cannot all align with the studs within the grid`);
  return definition;
}

function readSequenceSymbol(raw: unknown, label: string): SequenceSymbol {
  const symbol = fields(raw, label);
  const pulses = string(symbol.pulses, `${label}.pulses`);
  if (!/^[.-]{1,12}$/.test(pulses)) throw new Error(`${label}.pulses must contain 1 to 12 dots or dashes`);
  return {
    id: string(symbol.id, `${label}.id`), label: string(symbol.label, `${label}.label`), pulses,
    ...(symbol.visual !== undefined ? { visual: readVisual(symbol.visual, `${label}.visual`) } : {}),
  };
}

function readMechanism(raw: unknown, label: string): LockMechanism {
  const mechanism = fields(raw, label);
  switch (mechanism.type) {
    case "code-lock": {
      const code = string(mechanism.code, `${label}.code`);
      if (!/^\d+$/.test(code)) throw new Error(`${label}.code must contain only digits`);
      return { type: "code-lock", code };
    }
    case "key-lock":
    case "item-socket":
      return { type: mechanism.type };
    case "visual-match": {
      const choices = unique(bounded(strings(mechanism.choices, `${label}.choices`), 2, `${label}.choices`), `${label}.choices`);
      const answer = string(mechanism.answer, `${label}.answer`);
      if (!choices.includes(answer)) throw new Error(`${label}.answer must name a choice`);
      return {
        type: "visual-match", choices, answer,
        ...(mechanism.requiresDetail !== undefined ? { requiresDetail: string(mechanism.requiresDetail, `${label}.requiresDetail`) } : {}),
      };
    }
    case "overlay-align":
      return readOverlay(mechanism, label);
    case "symbol-sequence": {
      const symbols = bounded(list(mechanism.symbols, `${label}.symbols`), 2, `${label}.symbols`).map((rawSymbol, index) => readSequenceSymbol(rawSymbol, `${label}.symbols[${index}]`));
      unique(symbols.map(({ id }) => id), `${label} symbol IDs`);
      unique(symbols.map(({ pulses }) => pulses), `${label} symbol pulses`);
      const signal = bounded(strings(mechanism.signal, `${label}.signal`), 1, `${label}.signal`);
      const answer = bounded(strings(mechanism.answer, `${label}.answer`), 1, `${label}.answer`);
      if (signal.length !== answer.length || answer.some((id, index) => symbols.find((symbol) => symbol.id === id)?.pulses !== signal[index])) {
        throw new Error(`${label}.answer must decode the signal using the declared symbols`);
      }
      return { type: "symbol-sequence", symbols, signal, answer };
    }
    case "ordered-sockets": {
      const items = unique(bounded(strings(mechanism.items, `${label}.items`), 2, `${label}.items`), `${label}.items`);
      const answer = unique(bounded(strings(mechanism.answer, `${label}.answer`), 2, `${label}.answer`), `${label}.answer`);
      if (answer.some((id) => !items.includes(id))) throw new Error(`${label}.answer must use allowed items`);
      return { type: "ordered-sockets", items, answer };
    }
    default:
      throw new Error(`${label}.type has an unknown mechanism`);
  }
}

export function readLock(raw: unknown, label: string): Lock {
  const logic = fields(raw, label);
  return {
    kind: "lock",
    id: string(logic.id, `${label}.id`),
    starting: boolean(logic.starting, `${label}.starting`),
    requiredClues: strings(logic.requiredClues, `${label}.requiredClues`),
    mechanism: readMechanism(logic.mechanism, `${label}.mechanism`),
    ...(logic.requiresSolved !== undefined ? { requiresSolved: unique(strings(logic.requiresSolved, `${label}.requiresSolved`), `${label}.requiresSolved`) } : {}),
    reveals: logic.reveals === undefined ? undefined : string(logic.reveals, `${label}.reveals`),
    ...(logic.records !== undefined ? { records: unique(strings(logic.records, `${label}.records`), `${label}.records`) } : {}),
    completesRoom: logic.completesRoom === undefined ? false : boolean(logic.completesRoom, `${label}.completesRoom`),
  };
}

function readLogic(raw: unknown, type: ObjectType, label: string, visual?: VisualClue): RoomObject["logic"] {
  if (raw === undefined) return;
  const logic = fields(raw, label);
  if (type === "document" || type === "surface-marking") {
    return {
      kind: "clue",
      starting: boolean(logic.starting, `${label}.starting`),
      content: string(logic.content ?? visual?.label, `${label}.content`),
    };
  }
  if (type === "key") {
    return logic.insideObjectId === undefined
      ? undefined
      : { kind: "key", insideObjectId: string(logic.insideObjectId, `${label}.insideObjectId`) };
  }
  if (type === "puzzle-piece") throw new Error(`${label} is unsupported on a puzzle piece`);
  return readLock(logic, label);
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
      reveals: lock.reveals, completesRoom: lock.completesRoom, requiresSolved: lock.requiresSolved, records: lock.records,
    };
  }
  const object: RoomObject = {
    id,
    type,
    position: [0, 0, 0], rotation: [0, 0, 0],
    canBePickedUp: item.canBePickedUp === undefined ? template?.canBePickedUp : boolean(item.canBePickedUp, `${id}.canBePickedUp`),
    ...readRoomObjectClues(item, id),
  };
  object.logic = readLogic(rawLogic, type, `${id}.logic`, object.visual);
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

export function isCollectible(object: RoomObject): boolean {
  return object.canBePickedUp ?? (object.type === "key" || object.type === "puzzle-piece");
}

export function validateReferences(room: RoomDefinition): void {
  const objects = new Map<string, RoomObject>();
  const locks = new Map<string, Lock>();
  for (const object of room.objects) {
    if (objects.has(object.id)) throw new Error(`duplicate object ID ${object.id}`);
    objects.set(object.id, object);
    if (object.logic?.kind === "lock") {
      if (locks.has(object.logic.id)) throw new Error(`duplicate puzzle ID ${object.logic.id}`);
      locks.set(object.logic.id, object.logic);
    }
  }
  for (const puzzleId of locks.keys()) {
    if (objects.has(puzzleId)) throw new Error(`puzzle ID ${puzzleId} is also an object ID`);
  }
  const checkedPuzzles = new Set<string>();
  const checkingPuzzles = new Set<string>();
  function checkPrerequisites(id: string): void {
    if (checkedPuzzles.has(id)) return;
    if (checkingPuzzles.has(id)) throw new Error(`requiresSolved cycle at ${id}`);
    const lock = locks.get(id);
    if (!lock) throw new Error(`requiresSolved references unknown puzzle ${id}`);
    checkingPuzzles.add(id);
    for (const prerequisite of lock.requiresSolved ?? []) checkPrerequisites(prerequisite);
    checkingPuzzles.delete(id);
    checkedPuzzles.add(id);
  }
  for (const id of locks.keys()) checkPrerequisites(id);
  const assignedKeys = new Set<string>();
  const assignedPieces = new Set<string>();
  function assignPiece(id: string): void {
    if (assignedPieces.has(id)) throw new Error(`item ${id} belongs to more than one installation mechanism`);
    assignedPieces.add(id);
  }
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
    if (object.tool && (object.type !== "prop" || !isCollectible(object))) {
      throw new Error(`${object.id}.tool requires a collectible prop`);
    }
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
    } else if (mechanism.type === "item-socket") {
      const [pieceId] = requiredClues;
      const piece = objects.get(pieceId);
      if (requiredClues.length !== 1 || piece?.type !== "puzzle-piece" || !isCollectible(piece)) {
        throw new Error(`${logic.id} must reference exactly one collectible puzzle piece`);
      }
      assignPiece(pieceId);
    } else if (mechanism.type === "visual-match") {
      for (const id of mechanism.choices) {
        if (!objects.get(id)?.visual) throw new Error(`${logic.id} choice ${id} must be a visual clue object`);
      }
      if (mechanism.requiresDetail && !objects.get(mechanism.requiresDetail)?.detail) {
        throw new Error(`${logic.id} requiresDetail must reference an object with detail artwork`);
      }
    } else if (mechanism.type === "overlay-align") {
      const item = objects.get(mechanism.itemId);
      if (!item || !isCollectible(item) || item.type === "key" || item.logic?.kind === "lock") {
        throw new Error(`${logic.id}.itemId must reference a collectible overlay item`);
      }
      assignPiece(mechanism.itemId);
    } else if (mechanism.type === "ordered-sockets") {
      for (const id of mechanism.items) {
        const item = objects.get(id);
        if (item?.type !== "puzzle-piece" || !isCollectible(item)) {
          throw new Error(`${logic.id} socket item ${id} must be a collectible puzzle piece`);
        }
        assignPiece(id);
      }
    }
    if (reveals && !locks.has(reveals) && objects.get(reveals)?.logic?.kind !== "clue") {
      throw new Error(`${logic.id} reveals an unknown puzzle or clue ${reveals}`);
    }
    for (const id of logic.records ?? []) {
      const clue = objects.get(id);
      if (!clue?.visual && clue?.logic?.kind !== "clue") throw new Error(`${logic.id} records an unknown clue ${id}`);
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
  const room: RoomDefinition = { id, size, spawns, objects, ...readRoomMetadata(data) };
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
