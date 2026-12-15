import { INTERACTION_RANGE, INVENTORY_SLOT_COUNT, PLAYER_RADIUS, PUZZLE_PIECE_SIZE } from "../shared/protocol.js";
import type { ClientMessage, ObjectType, ObjectView, RoomStateView, Vec3 } from "../shared/protocol.js";
import { DOOR_SIZE, PROP_SIZE, SAFE_SIZE } from "../shared/room-geometry.js";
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
  if (object.logic?.kind === "clue") return progress.available.includes(object.id);
  if (object.type === "puzzle-piece") {
    return !room.objects.some(({ logic }) => logic?.kind === "lock" && logic.mechanism.type === "item-socket" &&
      logic.requiredClues[0] === object.id && progress.solved.includes(logic.id));
  }
  if (object.type !== "key") return true;
  if (progress.usedKeys.includes(object.id)) return false;
  if (object.logic?.kind !== "key") return true;
  const containerId = object.logic.insideObjectId;
  const container = room.objects.find(({ id }) => id === containerId);
  return container?.logic?.kind === "lock" && progress.solved.includes(container.logic.id);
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
  if ((type === "document" || type === "surface-marking") && logic?.kind === "clue") view.text = logic.content;
  if (logic?.kind === "lock") {
    view.open = progress.solved.includes(logic.id);
    view.lock = { type: logic.mechanism.type, available: progress.available.includes(logic.id) };
    if (logic.mechanism.type === "code-lock") view.lock.digits = logic.mechanism.code.length;
  }
  return view;
}

export function viewState(room: RoomDefinition, progress: Progress, playerId: string): RoomStateView {
  const clues = progress.inspected.flatMap((objectId) => {
    const logic = room.objects.find((object) => object.id === objectId)?.logic;
    return logic?.kind === "clue" ? [{ objectId, content: logic.content }] : [];
  });
  const heldItems = progress.held.flatMap(({ objectId, playerId: holder }) => {
    if (holder !== playerId) return [];
    const object = room.objects.find(({ id }) => id === objectId);
    return object ? [viewObject(object, progress)] : [];
  });
  return {
    objects: room.objects.filter((object) => visible(object, room, progress)).map((object) => viewObject(object, progress)),
    heldItems,
    clues,
    complete: progress.complete,
    remainingMs: progress.deadlineAt === undefined ? undefined : Math.max(0, progress.deadlineAt - Date.now()),
    expired: progress.expired,
  };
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

const solidSizes: Partial<Record<ObjectType, Vec3>> = { prop: PROP_SIZE, safe: SAFE_SIZE, door: DOOR_SIZE };
const looseItemRadius = 0.23;
const looseItemFloorOffsets: Partial<Record<ObjectType, number>> = {
  document: 0.003,
  key: 0.022,
  "puzzle-piece": PUZZLE_PIECE_SIZE[2] / 2 + 0.001,
};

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
  const size = solidSizes[object.type];
  const radius = size ? Math.hypot(size[0], size[2]) / 2 : looseItemRadius;
  const floorY = looseItemFloorOffsets[object.type] ?? 0;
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
      const obstacleSize = solidSizes[other.type];
      if (obstacleSize) {
        return oy < height && oy + obstacleSize[1] > 0 && blocksDrop(obstacle, obstacleSize, from, position, radius);
      }
      return canBePickedUp(other) && oy <= height + (looseItemFloorOffsets[other.type] ?? 0) &&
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
