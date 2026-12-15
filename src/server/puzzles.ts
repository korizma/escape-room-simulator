import { INTERACTION_RANGE, INVENTORY_SLOT_COUNT, PLAYER_RADIUS } from "../shared/protocol.js";
import type { ClientMessage, ObjectView, RoomStateView, Vec3 } from "../shared/protocol.js";
import { getObjectSize, isSolidObject } from "../shared/object-catalog.js";
import type { Lock, RoomDefinition, RoomObject } from "./rooms.js";

type ObjectPose = Pick<RoomObject, "position" | "rotation">;
type DroppedItem = ObjectPose & { objectId: string };

export interface Progress {
  available: string[];
  solved: string[];
  held: { objectId: string; playerId: string }[];
  dropped?: DroppedItem[];
  usedKeys: string[];
  inspected: string[];
  complete: boolean;
  deadlineAt?: number;
  expired?: boolean;
}

type RoomAction = Extract<ClientMessage, { objectId: string }>;
type InteractionOutcome =
  | { error: string }
  | { note: string; progress?: Progress }
  | { progress: Progress; pickedUp: Pick<RoomObject, "id" | "type">; note?: string }
  | { progress: Progress };

export function startProgress(room: RoomDefinition): Progress {
  const available: string[] = [];
  for (const object of room.objects) {
    const logic = object.logic;
    if (logic?.kind === "lock" && logic.starting) available.push(logic.id);
    if (logic?.kind === "clue" && logic.starting) available.push(object.id);
  }
  return { available, solved: [], held: [], usedKeys: [], inspected: [], complete: false };
}

function visible(object: RoomObject, room: RoomDefinition, progress: Progress): boolean {
  if (progress.held.some(({ objectId }) => objectId === object.id)) return false;
  const containerId = object.insideObjectId ?? (object.logic?.kind === "key" ? object.logic.insideObjectId : undefined);
  if (containerId && !progress.dropped?.some(({ objectId }) => objectId === object.id)) {
    const container = room.objects.find(({ id }) => id === containerId);
    if (!container || container.logic?.kind !== "lock" || !progress.solved.includes(container.logic.id) ||
        !visible(container, room, progress)) return false;
  }
  if (object.logic?.kind === "clue") return progress.available.includes(object.id);
  if (object.type === "puzzle-piece") {
    return !room.objects.some(({ logic }) => logic?.kind === "lock" && logic.mechanism.type === "item-socket" &&
      logic.requiredClues[0] === object.id && progress.solved.includes(logic.id));
  }
  if (object.type !== "key") return true;
  if (progress.usedKeys.includes(object.id)) return false;
  return true;
}

function canBePickedUp(object: RoomObject): boolean {
  return object.canBePickedUp ?? (object.type === "key" || object.type === "puzzle-piece");
}

function pose(object: RoomObject, progress: Progress): ObjectPose {
  return progress.dropped?.find(({ objectId }) => objectId === object.id) ?? object;
}

function viewObject(object: RoomObject, progress: Progress): ObjectView {
  const { id, type, logic } = object;
  const { position, rotation } = pose(object, progress);
  const view: ObjectView = { id, type, position, rotation, canBePickedUp: canBePickedUp(object) };
  if (object.template) view.template = object.template;
  if (object.appearance) view.appearance = object.appearance;
  if ((type === "document" || type === "surface-marking") && logic?.kind === "clue") view.text = logic.content;
  if (logic?.kind === "lock") {
    view.open = progress.solved.includes(logic.id);
    view.lock = { type: logic.mechanism.type, available: progress.available.includes(logic.id) };
    if (object.lockMount) view.lock.mount = object.lockMount;
    if (logic.mechanism.type === "code-lock") view.lock.digits = logic.mechanism.code.length;
  }
  return view;
}

// Build the shared projection once for a progress broadcast. Keep this scoped to
// the broadcast so mutable authored rooms and later progress never leave stale views.
export function createStateViews(room: RoomDefinition, progress: Progress, now = Date.now()): (playerId: string) => RoomStateView {
  let objectsById: Map<string, RoomObject> | undefined;
  const objectById = (id: string) => {
    objectsById ??= new Map(room.objects.map((object) => [object.id, object]));
    return objectsById.get(id);
  };
  const clues = progress.inspected.flatMap((objectId) => {
    const logic = objectById(objectId)?.logic;
    return logic?.kind === "clue" ? [{ objectId, content: logic.content }] : [];
  });
  const heldByPlayer = new Map<string, ObjectView[]>();
  for (const { objectId, playerId } of progress.held) {
    const object = objectById(objectId);
    if (!object) continue;
    let items = heldByPlayer.get(playerId);
    if (!items) heldByPlayer.set(playerId, items = []);
    items.push(viewObject(object, progress));
  }
  const common = {
    objects: room.objects.filter((object) => visible(object, room, progress)).map((object) => viewObject(object, progress)),
    clues,
    complete: progress.complete,
    remainingMs: progress.deadlineAt === undefined ? undefined : Math.max(0, progress.deadlineAt - now),
    expired: progress.expired,
  };
  return (playerId) => ({ ...common, heldItems: heldByPlayer.get(playerId) ?? [] });
}

export function viewState(room: RoomDefinition, progress: Progress, playerId: string): RoomStateView {
  return createStateViews(room, progress)(playerId);
}

function discover(progress: Progress, objectId: string): Progress {
  if (progress.inspected.includes(objectId)) return progress;
  return { ...progress, inspected: [...progress.inspected, objectId] };
}

function solve(progress: Progress, lock: Lock): Progress {
  const available = lock.reveals && !progress.available.includes(lock.reveals)
    ? [...progress.available, lock.reveals]
    : progress.available;
  return { ...progress, available, solved: [...progress.solved, lock.id], complete: lock.completesRoom };
}

const looseItemRadius = 0.23;

function floorOffset(object: RoomObject): number {
  return isSolidObject(object) ? 0 : getObjectSize(object)[2] / 2 + 0.001;
}

function solidSize(object: RoomObject, progress: Progress): Vec3 | undefined {
  if (!isSolidObject(object)) return;
  if (object.type === "door" && object.logic?.kind === "lock" && progress.solved.includes(object.logic.id)) return;
  return getObjectSize(object);
}

function blocksDrop(obstacle: ObjectPose, size: Vec3, from: Vec3, to: Vec3, radius: number): boolean {
  const [x, , z] = obstacle.position;
  const angle = obstacle.rotation[1] * Math.PI / 180;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const toLocal = ([px, , pz]: Vec3) => [(px - x) * cos - (pz - z) * sin, (px - x) * sin + (pz - z) * cos];
  const start = toLocal(from);
  const end = toLocal(to);
  const halfSize = [size[0] / 2, size[2] / 2];
  if (end.every((value, axis) => Math.abs(value) < halfSize[axis] + radius)) return true;

  // Check the horizontal path so an item cannot be dropped through a solid object.
  let enters = 0;
  let exits = 1;
  for (let axis = 0; axis < halfSize.length; axis++) {
    const delta = end[axis] - start[axis];
    if (Math.abs(delta) < 1e-9) {
      if (Math.abs(start[axis]) >= halfSize[axis]) return false;
      continue;
    }
    const first = (-halfSize[axis] - start[axis]) / delta;
    const second = (halfSize[axis] - start[axis]) / delta;
    enters = Math.max(enters, Math.min(first, second));
    exits = Math.min(exits, Math.max(first, second));
  }
  return enters < exits;
}

function dropPose(room: RoomDefinition, progress: Progress, object: RoomObject, from: Vec3, yaw: number): ObjectPose | undefined {
  const size = isSolidObject(object) ? getObjectSize(object) : undefined;
  const dimensions = getObjectSize(object);
  const radius = size ? Math.hypot(size[0], size[2]) / 2 : Math.max(looseItemRadius, Math.hypot(dimensions[0], dimensions[1]) / 2);
  const floorY = floorOffset(object);
  const height = size?.[1] ?? Math.max(floorY * 2, 0.012);
  const { width, depth } = room.size;
  if (height > room.size.height) return;
  const obstacles = room.objects.filter((other) => visible(other, room, progress));

  for (const distance of [1, 0.5, 1.5]) {
    if (distance < PLAYER_RADIUS + radius) continue;
    const x = from[0] + distance * Math.sin(yaw);
    const z = from[2] + distance * Math.cos(yaw);
    if (x < radius || x > width - radius || z < radius || z > depth - radius) continue;

    const position: Vec3 = [x, floorY, z];
    const blocked = obstacles.some((other) => {
      const obstacle = pose(other, progress);
      const [ox, oy, oz] = obstacle.position;
      const obstacleSize = solidSize(other, progress);
      if (obstacleSize) {
        return oy < height && oy + obstacleSize[1] > 0 && blocksDrop(obstacle, obstacleSize, from, position, radius);
      }
      return canBePickedUp(other) && oy <= height + floorOffset(other) &&
        Math.hypot(x - ox, z - oz) < radius + looseItemRadius;
    });
    if (!blocked) return { position, rotation: [size ? 0 : -90, yaw * 180 / Math.PI, 0] };
  }
}

export function interact(room: RoomDefinition, progress: Progress, playerId: string, position: Vec3, action: RoomAction, yaw = 0): InteractionOutcome {
  if (progress.complete) return { error: "This room is already complete." };
  const object = room.objects.find(({ id }) => id === action.objectId);
  if (action.type === "dropItem") {
    if (!object || !progress.held.some(({ objectId, playerId: holder }) => objectId === object.id && holder === playerId)) {
      return { error: "You are not holding that item." };
    }
    const placement = dropPose(room, progress, object, position, yaw);
    if (!placement) return { error: "There is no clear spot to drop that item." };
    return {
      progress: {
        ...progress,
        held: progress.held.filter(({ objectId }) => objectId !== object.id),
        dropped: [...(progress.dropped ?? []).filter(({ objectId }) => objectId !== object.id), { objectId: object.id, ...placement }],
      },
    };
  }
  if (!object || !visible(object, room, progress)) return { error: "That object is unavailable." };
  const [x, y, z] = pose(object, progress).position;
  if (Math.hypot(x - position[0], y - position[1], z - position[2]) > INTERACTION_RANGE) {
    return { error: "Move closer to interact." };
  }
  const logic = object.logic;
  if (action.type === "inspect") {
    if (logic?.kind !== "clue") return { note: "There is nothing written here." };
    const discovered = discover(progress, object.id);
    return { note: logic.content, progress: discovered === progress ? undefined : discovered };
  }
  if (action.type === "pickUpItem") {
    if (!canBePickedUp(object)) return { error: "That object cannot be picked up." };
    if (object.type !== "key" && progress.held.filter(({ playerId: holder }) => holder === playerId).length >= INVENTORY_SLOT_COUNT) {
      return { error: "Your inventory is full." };
    }
    const discovered = logic?.kind === "clue" ? discover(progress, object.id) : progress;
    return {
      progress: { ...discovered, held: [...progress.held, { objectId: object.id, playerId }] },
      pickedUp: { id: object.id, type: object.type },
      note: logic?.kind === "clue" ? logic.content : undefined,
    };
  }
  if (logic?.kind !== "lock" || !progress.available.includes(logic.id)) {
    return { error: "This lock is unavailable." };
  }
  if (progress.solved.includes(logic.id)) return { error: "This lock is already open." };
  if (action.type === "submitCode") {
    if (logic.mechanism.type !== "code-lock" || action.code !== logic.mechanism.code) {
      return { error: "Incorrect code." };
    }
    return { progress: solve(progress, logic) };
  }
  const isKey = action.type === "useKey";
  const itemId = isKey ? action.keyId : action.itemId;
  if (logic.mechanism.type !== (isKey ? "key-lock" : "item-socket") || itemId !== logic.requiredClues[0]) {
    return { error: isKey ? "That key does not fit." : "That item does not fit." };
  }
  if (!progress.held.some(({ objectId, playerId: holder }) => objectId === itemId && holder === playerId)) {
    return { error: isKey ? "Pick up the key first." : "Pick up the puzzle piece first." };
  }
  return {
    progress: {
      ...solve(progress, logic),
      held: progress.held.filter(({ objectId }) => objectId !== itemId),
      usedKeys: isKey ? [...progress.usedKeys, itemId] : progress.usedKeys,
    },
  };
}
