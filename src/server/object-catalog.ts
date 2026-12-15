import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { OBJECT_TYPES } from "../shared/protocol.js";
import type { LockType, ObjectType, Vec3 } from "../shared/protocol.js";
import { DEFAULT_LOCK_TEMPLATES, DEFAULT_OBJECT_TEMPLATES } from "../shared/object-catalog.js";
import type { LockTemplate, ObjectAnchor, ObjectAppearance, ObjectModel, ObjectTemplate } from "../shared/object-catalog.js";

export interface ObjectCatalog {
  objects: Map<string, ObjectTemplate>;
  locks: Map<string, LockTemplate>;
}

export const DEFAULT_CATALOG: ObjectCatalog = {
  objects: new Map(DEFAULT_OBJECT_TEMPLATES.map((template) => [template.id, template])),
  locks: new Map(DEFAULT_LOCK_TEMPLATES.map((template) => [template.id, template])),
};

type Fields = Record<string, unknown>;
const models: ObjectModel[] = ["prop", "note", "wall-notice", "marking", "key", "tile", "cabinet", "safe", "door", "magnifier", "evidence-tray", "drawer", "route-board", "tracing-sheet", "telegraph", "dispatch-box", "writing-desk", "bookshelf", "fireplace"];
const compatibleModels: Record<ObjectType, ObjectModel[]> = {
  prop: ["prop", "cabinet", "magnifier", "evidence-tray", "drawer", "route-board", "telegraph", "dispatch-box", "writing-desk", "bookshelf", "fireplace"], document: ["note", "wall-notice", "tracing-sheet"], "surface-marking": ["marking"],
  safe: ["safe"], key: ["key"], door: ["door"], "puzzle-piece": ["tile"],
};

export function catalogFields(value: unknown, label: string): Fields {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value as Fields;
}

function name(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} must be a nonempty string`);
  return value;
}

function vector(value: unknown, label: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every((entry) => typeof entry === "number" && Number.isFinite(entry))) {
    throw new Error(`${label} must contain three finite numbers`);
  }
  return value as Vec3;
}

export function readAppearance(raw: unknown, base: ObjectAppearance | undefined, type: ObjectType, label: string): ObjectAppearance {
  const data = raw === undefined ? {} : catalogFields(raw, label);
  const model = (data.model ?? base?.model) as ObjectModel;
  if (!models.includes(model) || !compatibleModels[type].includes(model)) throw new Error(`${label}.model is incompatible with ${type}`);
  const size = vector(data.size ?? base?.size, `${label}.size`);
  if (size.some((entry) => entry <= 0)) throw new Error(`${label}.size must contain positive dimensions`);
  const rawColors = data.colors === undefined ? {} : catalogFields(data.colors, `${label}.colors`);
  const colors = {} as ObjectAppearance["colors"];
  for (const key of ["body", "panel", "detail"] as const) {
    const value = rawColors[key] ?? base?.colors[key];
    if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${label}.colors.${key} must be a six-digit hex color`);
    colors[key] = value;
  }
  const emblem = data.emblem ?? base?.emblem;
  if (emblem !== undefined && !["moon", "anchor", "crown"].includes(emblem as string)) throw new Error(`${label}.emblem must be moon, anchor, or crown`);
  if (emblem !== undefined && model !== "tile") throw new Error(`${label}.emblem is only supported for tile models`);
  return { model, size: [...size], colors, ...(emblem === undefined ? {} : { emblem: emblem as "moon" | "anchor" | "crown" }) };
}

function readAnchors(raw: unknown, base: ObjectTemplate | undefined, size: Vec3, label: string): Record<string, ObjectAnchor> {
  const anchors: Record<string, ObjectAnchor> = Object.create(null);
  for (const [id, anchor] of Object.entries(base?.anchors ?? {})) {
    anchors[id] = { position: anchor.position.map((value, axis) => value * size[axis] / base!.appearance.size[axis]) as Vec3, rotation: anchor.rotation ? [...anchor.rotation] : undefined, surface: anchor.surface };
  }
  if (raw === undefined) return anchors;
  for (const [id, value] of Object.entries(catalogFields(raw, label))) {
    const data = catalogFields(value, `${label}.${id}`);
    if (data.surface !== undefined && typeof data.surface !== "boolean") throw new Error(`${label}.${id}.surface must be true or false`);
    anchors[id] = {
      position: vector(data.position, `${label}.${id}.position`),
      rotation: data.rotation === undefined ? undefined : vector(data.rotation, `${label}.${id}.rotation`),
      surface: data.surface as boolean | undefined,
    };
  }
  return anchors;
}

/** Resolve all files together so forward references and inheritance across files work. */
export function readCatalog(documents: unknown[]): ObjectCatalog {
  const objectDefinitions = new Map<string, Fields>();
  const lockDefinitions = new Map<string, Fields>();
  for (const raw of documents) {
    const document = catalogFields(raw, "catalog");
    for (const [field, definitions, defaults] of [
      ["objects", objectDefinitions, DEFAULT_CATALOG.objects], ["locks", lockDefinitions, DEFAULT_CATALOG.locks],
    ] as const) {
      if (document[field] === undefined) continue;
      if (!Array.isArray(document[field])) throw new Error(`catalog.${field} must be an array`);
      for (const item of document[field]) {
        const data = catalogFields(item, `catalog.${field} entry`);
        const id = name(data.id, "catalog template ID");
        if (definitions.has(id) || defaults.has(id)) throw new Error(`duplicate catalog template ${id}`);
        definitions.set(id, data);
      }
    }
  }
  const catalog: ObjectCatalog = { objects: new Map(DEFAULT_CATALOG.objects), locks: new Map(DEFAULT_CATALOG.locks) };
  const resolving = new Set<string>();
  function resolveObject(id: string): ObjectTemplate {
    const resolved = catalog.objects.get(id);
    if (resolved) return resolved;
    const data = objectDefinitions.get(id);
    if (!data) throw new Error(`unknown object template ${id}`);
    if (resolving.has(id)) throw new Error(`object template inheritance cycle at ${id}`);
    resolving.add(id);
    const base = data.extends === undefined ? undefined : resolveObject(name(data.extends, `${id}.extends`));
    const type = OBJECT_TYPES.find((type) => type === (data.type ?? base?.type));
    if (!type) throw new Error(`${id} has an unknown object type`);
    const appearance = readAppearance(data.appearance, base?.appearance, type, `${id}.appearance`);
    if (data.canBePickedUp !== undefined && typeof data.canBePickedUp !== "boolean") throw new Error(`${id}.canBePickedUp must be true or false`);
    const template: ObjectTemplate = {
      id, type, appearance,
      canBePickedUp: data.canBePickedUp as boolean | undefined ?? base?.canBePickedUp ?? (type === "key" || type === "puzzle-piece"),
      anchors: readAnchors(data.anchors, base, appearance.size, `${id}.anchors`),
    };
    resolving.delete(id);
    catalog.objects.set(id, template);
    return template;
  }
  function resolveLock(id: string): LockTemplate {
    const resolved = catalog.locks.get(id);
    if (resolved) return resolved;
    const data = lockDefinitions.get(id);
    if (!data) throw new Error(`unknown lock template ${id}`);
    if (resolving.has(id)) throw new Error(`lock template inheritance cycle at ${id}`);
    resolving.add(id);
    const base = data.extends === undefined ? undefined : resolveLock(name(data.extends, `${id}.extends`));
    const type = (data.type ?? base?.type) as LockType;
    if (!["code-lock", "key-lock", "item-socket"].includes(type)) throw new Error(`${id} has an unknown lock type`);
    const template: LockTemplate = { id, type };
    resolving.delete(id);
    catalog.locks.set(id, template);
    return template;
  }
  for (const id of objectDefinitions.keys()) resolveObject(id);
  for (const id of lockDefinitions.keys()) resolveLock(id);
  return catalog;
}

export function loadCatalog(directory: string): ObjectCatalog {
  if (!existsSync(directory)) return DEFAULT_CATALOG;
  const files = readdirSync(directory, { withFileTypes: true }).filter((file) => file.isFile() && file.name.endsWith(".json"));
  return readCatalog(files.sort((a, b) => a.name.localeCompare(b.name)).map((file) => {
    try { return JSON.parse(readFileSync(join(directory, file.name), "utf8")) as unknown; }
    catch (error) { throw new Error(`${file.name}: ${String(error)}`); }
  }));
}
