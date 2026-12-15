import type { LockType, ObjectType, Vec3 } from "./protocol.js";

export type ObjectModel = "prop" | "note" | "wall-notice" | "marking" | "key" | "tile" | "cabinet" | "safe" | "door" | "magnifier" | "evidence-tray" | "drawer" | "route-board" | "tracing-sheet" | "telegraph" | "dispatch-box" | "writing-desk" | "bookshelf" | "fireplace";

export interface ObjectAppearance {
  model: ObjectModel;
  size: Vec3;
  colors: { body: string; panel: string; detail: string };
  emblem?: "moon" | "anchor" | "crown";
}

export interface ObjectAnchor {
  position: Vec3;
  rotation?: Vec3;
  /** Place the child's lower bound just above the anchor's local XY plane. */
  surface?: boolean;
}

export interface ObjectTemplate {
  id: string;
  type: ObjectType;
  appearance: ObjectAppearance;
  canBePickedUp: boolean;
  anchors: Record<string, ObjectAnchor>;
}

export interface LockTemplate {
  id: string;
  type: LockType;
}

const walnut = "#392b25";
const espresso = "#211915";
const paper = "#f2e8d8";
const brass = "#c79d58";

function appearance(model: ObjectModel, size: Vec3, body = walnut, panel = espresso, detail = brass): ObjectAppearance {
  return { model, size, colors: { body, panel, detail } };
}

function containerAnchors([width, height, depth]: Vec3): Record<string, ObjectAnchor> {
  return {
    top: { position: [0, height, 0], rotation: [-90, 0, 0], surface: true },
    interior: { position: [0, Math.min(width, height, depth) * 0.095, depth * 0.15], rotation: [-90, 0, 0], surface: true },
    lockMount: { position: [-width * 0.14, height * 0.57, depth / 2 + Math.min(width, height, depth) * 0.095 * 0.4] },
  };
}

export const DEFAULT_OBJECT_TEMPLATES: readonly ObjectTemplate[] = [
  { id: "loose-note", type: "document", appearance: appearance("note", [0.37, 0.26, 0.004], paper, espresso, espresso), canBePickedUp: true, anchors: {} },
  { id: "wall-notice", type: "document", appearance: appearance("wall-notice", [0.41, 0.30, 0.025], paper, walnut, espresso), canBePickedUp: false, anchors: {} },
  { id: "surface-marking", type: "surface-marking", appearance: appearance("marking", [1.4, 0.4, 0.012], paper, paper), canBePickedUp: false, anchors: {} },
  { id: "brass-key", type: "key", appearance: appearance("key", [0.18, 0.28, 0.042], brass, brass), canBePickedUp: true, anchors: {} },
  { id: "puzzle-tile", type: "puzzle-piece", appearance: appearance("tile", [0.18, 0.15, 0.035], brass, espresso), canBePickedUp: true, anchors: {} },
  { id: "moon-tile", type: "puzzle-piece", appearance: { ...appearance("tile", [0.18, 0.15, 0.035], brass, espresso), emblem: "moon" }, canBePickedUp: true, anchors: {} },
  { id: "anchor-tile", type: "puzzle-piece", appearance: { ...appearance("tile", [0.18, 0.15, 0.035], brass, espresso), emblem: "anchor" }, canBePickedUp: true, anchors: {} },
  { id: "crown-tile", type: "puzzle-piece", appearance: { ...appearance("tile", [0.18, 0.15, 0.035], brass, espresso), emblem: "crown" }, canBePickedUp: true, anchors: {} },
  { id: "holmes-magnifier", type: "prop", appearance: appearance("magnifier", [0.24, 0.07, 0.24], brass, "#34332e", "#d1b978"), canBePickedUp: true, anchors: {} },
  { id: "boot-evidence-tray", type: "prop", appearance: appearance("evidence-tray", [0.9, 0.08, 0.55], walnut, "#73553b"), canBePickedUp: false, anchors: { evidence: { position: [0, 0.09, 0.03], rotation: [-90, 0, 0], surface: true } } },
  { id: "holmes-evidence-drawer", type: "prop", appearance: appearance("drawer", [0.75, 0.42, 0.4], walnut, "#594437"), canBePickedUp: false, anchors: { reward: { position: [0, 0.09, 0.29], rotation: [-90, 0, 0], surface: true } } },
  { id: "london-route-board", type: "prop", appearance: appearance("route-board", [1.55, 1.15, 0.16], walnut, "#c9ad78"), canBePickedUp: false, anchors: { map: { position: [0, 0.575, 0.11], rotation: [-90, 0, 0], surface: true }, reward: { position: [0, 0.11, 0.24], rotation: [-90, 0, 0], surface: true } } },
  { id: "route-tracing-sheet", type: "document", appearance: appearance("tracing-sheet", [0.72, 0.72, 0.006], "#ded5bd", "#c7bd9f", "#8a7654"), canBePickedUp: true, anchors: {} },
  { id: "courier-telegraph", type: "prop", appearance: appearance("telegraph", [0.85, 0.32, 0.55], walnut, "#3c3029"), canBePickedUp: false, anchors: { strip: { position: [0, 0.2, 0.11], rotation: [-90, 0, 0], surface: true }, reward: { position: [0, 0.08, 0.38], rotation: [-90, 0, 0], surface: true } } },
  { id: "courier-dispatch-box", type: "prop", appearance: appearance("dispatch-box", [0.75, 0.38, 0.58], "#581c1c", "#752626", brass), canBePickedUp: false, anchors: containerAnchors([0.75, 0.38, 0.58]) },
  { id: "holmes-writing-desk", type: "prop", appearance: appearance("writing-desk", [2, 0.82, 0.9], walnut, "#594437"), canBePickedUp: false, anchors: { top: { position: [0, 0.82, 0], rotation: [-90, 0, 0], surface: true } } },
  { id: "holmes-bookshelf", type: "prop", appearance: appearance("bookshelf", [1.2, 2, 0.38], walnut, "#594437"), canBePickedUp: false, anchors: {} },
  { id: "holmes-fireplace", type: "prop", appearance: appearance("fireplace", [1.5, 1.7, 0.45], walnut, "#30241f"), canBePickedUp: false, anchors: {} },
  { id: "wooden-cabinet", type: "prop", appearance: appearance("cabinet", [0.8, 0.75, 0.8], walnut, "#594437"), canBePickedUp: false, anchors: containerAnchors([0.8, 0.75, 0.8]) },
  { id: "small-metal-safe", type: "safe", appearance: appearance("safe", [0.95, 0.91, 0.78], espresso, "#594437"), canBePickedUp: false, anchors: containerAnchors([0.95, 0.91, 0.78]) },
  { id: "wooden-door", type: "door", appearance: appearance("door", [1, 2.08, 0.14], walnut, "#594437"), canBePickedUp: false, anchors: { lockMount: { position: [0.3, 2.08 * 0.6, 0.14 * 0.43] } } },
  { id: "plain-prop", type: "prop", appearance: appearance("prop", [0.8, 0.75, 0.8]), canBePickedUp: false, anchors: { top: { position: [0, 0.75, 0], rotation: [-90, 0, 0], surface: true } } },
];

export const DEFAULT_LOCK_TEMPLATES: readonly LockTemplate[] = [
  { id: "numeric-keypad", type: "code-lock" },
  { id: "keyhole", type: "key-lock" },
  { id: "item-socket", type: "item-socket" },
];

const defaultIds: Record<ObjectType, string> = {
  prop: "plain-prop", document: "loose-note", "surface-marking": "surface-marking",
  safe: "small-metal-safe", key: "brass-key", door: "wooden-door", "puzzle-piece": "puzzle-tile",
};

export function getDefaultAppearance(type: ObjectType): ObjectAppearance {
  return DEFAULT_OBJECT_TEMPLATES.find(({ id }) => id === defaultIds[type])!.appearance;
}

export function getObjectSize(object: { type: ObjectType; appearance?: ObjectAppearance }): Vec3 {
  return (object.appearance ?? getDefaultAppearance(object.type)).size;
}

export function isSolidObject(object: { type: ObjectType; appearance?: ObjectAppearance }): boolean {
  return ["prop", "cabinet", "safe", "door", "evidence-tray", "drawer", "route-board", "telegraph", "dispatch-box", "writing-desk", "bookshelf", "fireplace"].includes((object.appearance ?? getDefaultAppearance(object.type)).model);
}
