import { INTERACTION_RANGE, INVENTORY_SLOT_COUNT, PLAYER_RADIUS } from "../shared/protocol.js";
import type { ClientMessage, JournalClue, ObjectView, OverlayPose, PuzzleAction, PuzzleChoice, PuzzleView, RoomStateView, Vec3, VisualClue } from "../shared/protocol.js";
import { getObjectSize, isSolidObject } from "../shared/object-catalog.js";
import { isCollectible, overlayAligned, overlayFits } from "./rooms.js";
import type { Lock, RoomDefinition, RoomObject } from "./rooms.js";

type ObjectPose = Pick<RoomObject, "position" | "rotation">;
type DroppedItem = ObjectPose & { objectId: string };

export type PuzzleProgress =
  | { type: "visual-match"; selected: string }
  | { type: "overlay-align"; itemId?: string; pose: OverlayPose }
  | { type: "symbol-sequence"; entries: string[] }
  | { type: "ordered-sockets"; slots: (string | null)[] };

export interface Progress {
  available: string[];
  solved: string[];
  held: { objectId: string; playerId: string }[];
  dropped?: DroppedItem[];
  usedKeys: string[];
  inspected: string[];
  details?: string[];
  mechanisms?: Record<string, PuzzleProgress>;
  complete: boolean;
  deadlineAt?: number;
  expired?: boolean;
}

type RoomAction = Extract<ClientMessage, { objectId: string }>;
type InteractionOutcome =
  | { error: string }
  | { note: string; visual?: VisualClue; progress?: Progress }
  | { progress: Progress; pickedUp: Pick<RoomObject, "id" | "type">; note?: string; visual?: VisualClue }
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

export function installedItems(state: PuzzleProgress): (string | null | undefined)[] {
  switch (state.type) {
    case "overlay-align": return [state.itemId];
    case "ordered-sockets": return state.slots;
    default: return [];
  }
}

function visible(object: RoomObject, room: RoomDefinition, progress: Progress): boolean {
  if (progress.held.some(({ objectId }) => objectId === object.id) ||
      Object.values(progress.mechanisms ?? {}).some((state) => installedItems(state).includes(object.id))) return false;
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

function pose(object: RoomObject, progress: Progress): ObjectPose {
  return progress.dropped?.find(({ objectId }) => objectId === object.id) ?? object;
}

function puzzleProgress(progress: Progress, puzzleId: string): PuzzleProgress | undefined {
  return progress.mechanisms && Object.hasOwn(progress.mechanisms, puzzleId) ? progress.mechanisms[puzzleId] : undefined;
}

function choice(id: string, room: RoomDefinition): PuzzleChoice {
  const object = room.objects.find((object) => object.id === id);
  return { id, label: object?.label ?? object?.visual?.label ?? id, ...(object?.visual ? { visual: object.visual } : {}) };
}

function puzzleView(lock: Lock, room: RoomDefinition, progress: Progress): PuzzleView | undefined {
  const { mechanism } = lock;
  const state = puzzleProgress(progress, lock.id);
  switch (mechanism.type) {
    case "visual-match": {
      const choices = mechanism.choices.filter((id) => {
        const object = room.objects.find((object) => object.id === id);
        return object && visible(object, room, progress);
      }).map((id) => choice(id, room));
      return { type: mechanism.type, choices, selected: state?.type === mechanism.type ? state.selected : undefined };
    }
    case "overlay-align": {
      const overlay = state?.type === mechanism.type ? state : undefined;
      const { itemId, grid, sheet, initial, registrations } = mechanism;
      const installed = overlay?.itemId === itemId;
      const sheetVisual = installed ? room.objects.find(({ id }) => id === itemId)?.visual : undefined;
      return { type: mechanism.type, itemId, grid, sheet, pose: overlay?.pose ?? initial, installed, registrations, sheetVisual };
    }
    case "symbol-sequence":
      return { type: mechanism.type, symbols: mechanism.symbols, signal: mechanism.signal, entries: state?.type === mechanism.type ? state.entries : [], length: mechanism.answer.length };
    case "ordered-sockets":
      return {
        type: mechanism.type,
        items: [...mechanism.items].sort().map((id) => choice(id, room)),
        slots: state?.type === mechanism.type ? state.slots : mechanism.answer.map(() => null),
      };
  }
}

function viewObject(object: RoomObject, room: RoomDefinition, progress: Progress): ObjectView {
  const { id, type, logic } = object;
  const { position, rotation } = pose(object, progress);
  const view: ObjectView = { id, type, position, rotation, canBePickedUp: isCollectible(object) };
  if (object.template) view.template = object.template;
  if (object.appearance) view.appearance = object.appearance;
  if (object.label) view.label = object.label;
  if (object.visual) view.visual = object.visual;
  if (object.detail) view.hasDetail = true;
  if (object.tool) view.tool = object.tool;
  if ((type === "document" || type === "surface-marking") && logic?.kind === "clue") view.text = logic.content;
  if (logic?.kind === "lock") {
    view.open = progress.solved.includes(logic.id);
    view.lock = { type: logic.mechanism.type, available: progress.available.includes(logic.id) };
    if (object.lockMount) view.lock.mount = object.lockMount;
    if (logic.mechanism.type === "code-lock") view.lock.digits = logic.mechanism.code.length;
    if (view.lock.available) {
      const puzzle = puzzleView(logic, room, progress);
      if (puzzle) view.puzzle = puzzle;
    }
  }
  return view;
}

function readClue(object: RoomObject, magnified = false): JournalClue | undefined {
  const visual = (magnified ? object.detail : undefined) ?? object.visual;
  const content = object.logic?.kind === "clue" ? object.logic.content : visual?.label;
  if (!content) return;
  return { objectId: object.id, content, ...(visual ? { visual } : {}) };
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
    const object = objectById(objectId);
    const clue = object && readClue(object, progress.details?.includes(objectId));
    return clue ? [clue] : [];
  });
  const heldByPlayer = new Map<string, ObjectView[]>();
  for (const { objectId, playerId } of progress.held) {
    const object = objectById(objectId);
    if (!object) continue;
    let items = heldByPlayer.get(playerId);
    if (!items) heldByPlayer.set(playerId, items = []);
    items.push(viewObject(object, room, progress));
  }
  const common = {
    objects: room.objects.filter((object) => visible(object, room, progress)).map((object) => viewObject(object, room, progress)),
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

function discover(progress: Progress, objectId: string, magnified = false): Progress {
  const withDetail = magnified && !progress.details?.includes(objectId)
    ? { ...progress, details: [...(progress.details ?? []), objectId] }
    : progress;
  return withDetail.inspected.includes(objectId) ? withDetail : { ...withDetail, inspected: [...withDetail.inspected, objectId] };
}

function solve(progress: Progress, lock: Lock): Progress {
  const available = lock.reveals && !progress.available.includes(lock.reveals)
    ? [...progress.available, lock.reveals]
    : progress.available;
  const solved = { ...progress, available, solved: [...progress.solved, lock.id], complete: lock.completesRoom };
  return (lock.records ?? []).reduce((current, id) => discover(current, id), solved);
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
      return isCollectible(other) && oy <= height + floorOffset(other) &&
        Math.hypot(x - ox, z - oz) < radius + looseItemRadius;
    });
    if (!blocked) return { position, rotation: [size ? 0 : -90, yaw * 180 / Math.PI, 0] };
  }
}

function isHeld(progress: Progress, playerId: string, objectId: string): boolean {
  return progress.held.some((held) => held.playerId === playerId && held.objectId === objectId);
}

function inventoryIsFull(progress: Progress, playerId: string): boolean {
  return progress.held.filter(({ playerId: holder }) => holder === playerId).length >= INVENTORY_SLOT_COUNT;
}

function installItem(progress: Progress, objectId: string): Progress {
  return {
    ...progress,
    held: progress.held.filter((held) => held.objectId !== objectId),
    dropped: progress.dropped?.filter((item) => item.objectId !== objectId),
  };
}

function returnItem(progress: Progress, playerId: string, objectId: string): Progress {
  return { ...progress, held: [...progress.held, { objectId, playerId }] };
}

function changePuzzle(progress: Progress, puzzleId: string, state: PuzzleProgress): InteractionOutcome {
  return { progress: { ...progress, mechanisms: { ...progress.mechanisms, [puzzleId]: state } } };
}

function sameSequence(expected: string[], actual: (string | null)[]): boolean {
  return expected.length === actual.length && expected.every((id, index) => id === actual[index]);
}

function interactWithPuzzle(room: RoomDefinition, progress: Progress, playerId: string, lock: Lock, action: PuzzleAction): InteractionOutcome {
  if (action.type === "submit" && lock.requiresSolved?.some((id) => !progress.solved.includes(id))) {
    return { error: "Finish the related puzzles first." };
  }
  const { mechanism } = lock;
  const current = puzzleProgress(progress, lock.id);
  const update = (state: PuzzleProgress, next = progress) => changePuzzle(next, lock.id, state);
  switch (mechanism.type) {
    case "visual-match": {
      const isVisibleChoice = (id: string) => {
        const card = room.objects.find((object) => object.id === id);
        return mechanism.choices.includes(id) && card && visible(card, room, progress);
      };
      if (action.type === "select") {
        if (!isVisibleChoice(action.choiceId)) return { error: "That comparison card is unavailable." };
        return update({ type: mechanism.type, selected: action.choiceId });
      }
      if (action.type === "submit") {
        if (mechanism.requiresDetail && !progress.details?.includes(mechanism.requiresDetail)) {
          return { error: "Inspect the evidence with the magnifier first." };
        }
        const selected = current?.type === mechanism.type ? current.selected : undefined;
        if (!selected || !isVisibleChoice(selected)) return { error: "Select a comparison card first." };
        if (selected !== mechanism.answer) return { error: "Those wear marks do not match." };
        return { progress: solve(discover(progress, selected), lock) };
      }
      break;
    }
    case "overlay-align": {
      const overlay = current?.type === mechanism.type ? current : undefined;
      const installed = overlay?.itemId === mechanism.itemId;
      const pose = overlay?.pose ?? mechanism.initial;
      if (action.type === "install") {
        if (installed) return { error: "The sheet is already installed." };
        if (action.itemId !== mechanism.itemId) return { error: "That item does not fit this board." };
        if (!isHeld(progress, playerId, action.itemId)) return { error: "Pick up the tracing sheet first." };
        return update({ type: mechanism.type, itemId: action.itemId, pose }, installItem(progress, action.itemId));
      }
      if (action.type === "remove" && action.slot === undefined) {
        if (!installed || action.itemId !== mechanism.itemId) return { error: "That sheet is no longer installed." };
        if (inventoryIsFull(progress, playerId)) return { error: "Your inventory is full." };
        return update({ type: mechanism.type, pose }, returnItem(progress, playerId, action.itemId));
      }
      if (action.type === "transform") {
        if (!installed) return { error: "Install the tracing sheet first." };
        if (!overlayFits(mechanism, action.pose)) return { error: "Keep the sheet inside the grid." };
        return update({ type: mechanism.type, itemId: mechanism.itemId, pose: action.pose });
      }
      if (action.type === "submit") {
        if (!installed) return { error: "Install the tracing sheet first." };
        if (!overlayAligned(mechanism, pose)) return { error: "Line up all the registration pins." };
        return { progress: solve(progress, lock) };
      }
      break;
    }
    case "symbol-sequence": {
      const entries = current?.type === mechanism.type ? current.entries : [];
      if (action.type === "append") {
        if (!mechanism.symbols.some(({ id }) => id === action.symbolId)) return { error: "That symbol is unavailable." };
        if (entries.length >= mechanism.answer.length) return { error: "Undo or clear an entry first." };
        return update({ type: mechanism.type, entries: [...entries, action.symbolId] });
      }
      if (action.type === "undo") return update({ type: mechanism.type, entries: entries.slice(0, -1) });
      if (action.type === "clear") return update({ type: mechanism.type, entries: [] });
      if (action.type === "submit") {
        if (entries.length < mechanism.answer.length) return { error: "Complete the sequence first." };
        if (!sameSequence(mechanism.answer, entries)) return { error: "The signal does not match." };
        return { progress: solve(progress, lock) };
      }
      break;
    }
    case "ordered-sockets": {
      const slots = current?.type === mechanism.type ? current.slots : mechanism.answer.map(() => null);
      if (action.type === "place" || action.type === "move" || action.type === "remove") {
        const { slot, itemId } = action;
        if (slot === undefined || !Number.isInteger(slot) || slot < 0 || slot >= slots.length) {
          return { error: "That socket is unavailable." };
        }
        const nextSlots = [...slots];
        if (action.type === "remove") {
          if (slots[slot] !== itemId) return { error: "That item is no longer in this socket." };
          if (inventoryIsFull(progress, playerId)) return { error: "Your inventory is full." };
          nextSlots[slot] = null;
          return update({ type: mechanism.type, slots: nextSlots }, returnItem(progress, playerId, itemId));
        }
        if (!mechanism.items.includes(itemId)) return { error: "That item does not fit these sockets." };
        if (slots[slot] !== null) return { error: "That socket is already occupied." };
        nextSlots[slot] = itemId;
        if (action.type === "move") {
          if (!Number.isInteger(action.fromSlot) || slots[action.fromSlot] !== itemId) return { error: "That item is no longer in this socket." };
          nextSlots[action.fromSlot] = null;
          return update({ type: mechanism.type, slots: nextSlots });
        }
        if (!isHeld(progress, playerId, itemId)) return { error: "Pick up that tile first." };
        return update({ type: mechanism.type, slots: nextSlots }, installItem(progress, itemId));
      }
      if (action.type === "submit") {
        if (slots.includes(null)) return { error: "Fill all the sockets first." };
        if (!sameSequence(mechanism.answer, slots)) return { error: "The tile order does not match." };
        return { progress: solve(progress, lock) };
      }
      break;
    }
  }
  return { error: "That control is unavailable here." };
}

export function interact(room: RoomDefinition, progress: Progress, playerId: string, position: Vec3, action: RoomAction, yaw = 0): InteractionOutcome {
  if (progress.complete) return { error: "This room is already complete." };
  const object = room.objects.find(({ id }) => id === action.objectId);
  if (action.type === "dropItem") {
    if (!object || !isHeld(progress, playerId, object.id)) {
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
    const magnified = action.toolId !== undefined;
    if (magnified) {
      const tool = room.objects.find(({ id }) => id === action.toolId);
      if (tool?.tool !== "magnifier" || !isHeld(progress, playerId, tool.id)) return { error: "Hold the magnifier first." };
      if (!object.detail) return { error: "There is no magnified detail here." };
    }
    const clue = readClue(object, magnified);
    if (!clue) return { note: "There is nothing written here." };
    const discovered = discover(progress, object.id, magnified);
    return { note: clue.content, visual: clue.visual, progress: discovered === progress ? undefined : discovered };
  }
  if (action.type === "pickUpItem") {
    if (!isCollectible(object)) return { error: "That object cannot be picked up." };
    if (inventoryIsFull(progress, playerId)) {
      return { error: "Your inventory is full." };
    }
    // Picking up authored documents still reads them. Tools and pieces can carry artwork without opening it.
    const clue = logic?.kind === "clue" ? readClue(object) : undefined;
    const discovered = clue ? discover(progress, object.id) : progress;
    return {
      progress: returnItem(discovered, playerId, object.id),
      pickedUp: { id: object.id, type: object.type },
      note: clue?.content,
      visual: clue?.visual,
    };
  }
  if (logic?.kind !== "lock" || !progress.available.includes(logic.id)) {
    return { error: "This lock is unavailable." };
  }
  if (progress.solved.includes(logic.id)) return { error: "This lock is already open." };
  if (action.type === "puzzleAction") return interactWithPuzzle(room, progress, playerId, logic, action.action);
  if (logic.requiresSolved?.some((id) => !progress.solved.includes(id))) return { error: "Finish the related puzzles first." };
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
  if (!isHeld(progress, playerId, itemId)) {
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
