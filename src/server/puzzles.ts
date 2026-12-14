import { INTERACTION_RANGE } from "../shared/protocol.js";
import type { ClientMessage, ObjectView, RoomStateView, Vec3 } from "../shared/protocol.js";
import type { Lock, RoomDefinition, RoomObject } from "./rooms.js";

export interface Progress {
  available: string[];
  solved: string[];
  held: { keyId: string; playerId: string }[];
  usedKeys: string[];
  complete: boolean;
}

type RoomAction = Extract<ClientMessage, { objectId: string }>;

export function startProgress(room: RoomDefinition): Progress {
  const available: string[] = [];
  for (const object of room.objects) {
    const logic = object.logic;
    if (logic?.kind === "lock" && logic.starting) available.push(logic.id);
    if (logic?.kind === "clue" && logic.starting) available.push(object.id);
  }
  return { available, solved: [], held: [], usedKeys: [], complete: false };
}

function visible(object: RoomObject, room: RoomDefinition, progress: Progress): boolean {
  if (object.logic?.kind === "clue") return progress.available.includes(object.id);
  if (object.type !== "key") return true;
  if (progress.usedKeys.includes(object.id) || progress.held.some(({ keyId }) => keyId === object.id)) return false;
  if (object.logic?.kind !== "key") return true;
  const containerId = object.logic.insideObjectId;
  const container = room.objects.find(({ id }) => id === containerId);
  return container?.logic?.kind === "lock" && progress.solved.includes(container.logic.id);
}

function viewObject(object: RoomObject, progress: Progress): ObjectView {
  const { id, type, position, rotation, logic } = object;
  const view: ObjectView = { id, type, position, rotation };
  if (type === "surface-marking" && logic?.kind === "clue") view.text = logic.content;
  if (logic?.kind === "lock") {
    view.open = progress.solved.includes(logic.id);
    view.lock = { type: logic.mechanism.type, available: progress.available.includes(logic.id) };
    if (logic.mechanism.type === "code-lock") view.lock.digits = logic.mechanism.code.length;
  }
  return view;
}

export function viewState(room: RoomDefinition, progress: Progress, playerId: string): RoomStateView {
  return {
    objects: room.objects.filter((object) => visible(object, room, progress)).map((object) => viewObject(object, progress)),
    heldKeys: progress.held.filter((held) => held.playerId === playerId).map(({ keyId }) => keyId),
    complete: progress.complete,
  };
}

function solve(progress: Progress, lock: Lock): Progress {
  const available = lock.reveals && !progress.available.includes(lock.reveals)
    ? [...progress.available, lock.reveals]
    : progress.available;
  return { ...progress, available, solved: [...progress.solved, lock.id], complete: lock.completesRoom };
}

export function interact(room: RoomDefinition, progress: Progress, playerId: string, position: Vec3, action: RoomAction):
  { error: string } | { note: string } | { progress: Progress } {
  if (progress.complete) return { error: "This room is already complete." };
  const object = room.objects.find(({ id }) => id === action.objectId);
  if (!object || !visible(object, room, progress)) return { error: "That object is unavailable." };
  const [x, y, z] = object.position;
  if (Math.hypot(x - position[0], y - position[1], z - position[2]) > INTERACTION_RANGE) {
    return { error: "Move closer to interact." };
  }
  const logic = object.logic;
  if (action.type === "inspect") {
    return { note: logic?.kind === "clue" ? logic.content : "There is nothing written here." };
  }
  if (action.type === "pickUpKey") {
    if (object.type !== "key") return { error: "That object is not a key." };
    return { progress: { ...progress, held: [...progress.held, { keyId: object.id, playerId }] } };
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
  if (logic.mechanism.type !== "key-lock" || action.keyId !== logic.requiredClues[0]) {
    return { error: "That key does not fit." };
  }
  if (!progress.held.some(({ keyId, playerId: holder }) => keyId === action.keyId && holder === playerId)) {
    return { error: "Pick up the key first." };
  }
  return {
    progress: {
      ...solve(progress, logic),
      held: progress.held.filter(({ keyId }) => keyId !== action.keyId),
      usedKeys: [...progress.usedKeys, action.keyId],
    },
  };
}
