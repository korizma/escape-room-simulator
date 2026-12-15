import { PUZZLE_INPUT_LIMIT } from "../shared/protocol.js";
import type { ClientMessage, PuzzleAction } from "../shared/protocol.js";

type MessageType = ClientMessage["type"];
type MessageOf<T extends MessageType> = Extract<ClientMessage, { type: T }>;
type Decoder<T extends MessageType> = (data: Record<string, unknown>) => MessageOf<T> | undefined;

export function isRejoinToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{32}$/.test(token);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isIndex(value: unknown, limit = PUZZLE_INPUT_LIMIT): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < limit;
}

function isOverlayCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < PUZZLE_INPUT_LIMIT;
}

function decodePuzzleAction(data: unknown): PuzzleAction | undefined {
  if (!record(data)) return;
  switch (data.type) {
    case "submit":
    case "undo":
    case "clear":
      return { type: data.type };
    case "select":
      if (typeof data.choiceId === "string") return { type: "select", choiceId: data.choiceId };
      return;
    case "append":
      if (typeof data.symbolId === "string") return { type: "append", symbolId: data.symbolId };
      return;
    case "install":
      if (typeof data.itemId === "string") return { type: "install", itemId: data.itemId };
      return;
    case "remove":
      if (typeof data.itemId !== "string") return;
      if (data.slot === undefined) return { type: "remove", itemId: data.itemId };
      if (isIndex(data.slot)) return { type: "remove", itemId: data.itemId, slot: data.slot };
      return;
    case "place":
      if (typeof data.itemId === "string" && isIndex(data.slot)) return { type: "place", itemId: data.itemId, slot: data.slot };
      return;
    case "move":
      if (typeof data.itemId === "string" && isIndex(data.slot) && isIndex(data.fromSlot)) {
        return { type: "move", itemId: data.itemId, slot: data.slot, fromSlot: data.fromSlot };
      }
      return;
    case "transform": {
      const pose = data.pose;
      if (record(pose) && isOverlayCoordinate(pose.x) && isOverlayCoordinate(pose.y) && isIndex(pose.turn, 4)) {
        return { type: "transform", pose: { x: pose.x, y: pose.y, turn: pose.turn } };
      }
    }
  }
}

const decoders = {
  create: (data) => typeof data.roomId === "string" && typeof data.name === "string" && (data.timed === undefined || typeof data.timed === "boolean")
    ? { type: "create", roomId: data.roomId, name: data.name, ...(data.timed !== undefined ? { timed: data.timed } : {}) } : undefined,
  join: (data) => typeof data.code === "string" && typeof data.name === "string"
    ? { type: "join", code: data.code, name: data.name } : undefined,
  resume: (data) => typeof data.token === "string" ? { type: "resume", token: data.token } : undefined,
  recentSessionHosts: (data) => Array.isArray(data.tokens) && data.tokens.length <= 100 && data.tokens.every(isRejoinToken)
    ? { type: "recentSessionHosts", tokens: data.tokens } : undefined,
  deleteSession: (data) => isRejoinToken(data.token) ? { type: "deleteSession", token: data.token } : undefined,
  start: () => ({ type: "start" }),
  move: (data) => Array.isArray(data.position) && data.position.length === 3 && data.position.every(Number.isFinite) &&
    typeof data.yaw === "number" && Number.isFinite(data.yaw)
    ? { type: "move", position: [data.position[0], data.position[1], data.position[2]], yaw: data.yaw } : undefined,
  inspect: (data) => typeof data.objectId === "string" && (data.toolId === undefined || typeof data.toolId === "string")
    ? { type: "inspect", objectId: data.objectId, ...(data.toolId !== undefined ? { toolId: data.toolId } : {}) } : undefined,
  pickUpItem: (data) => typeof data.objectId === "string" ? { type: "pickUpItem", objectId: data.objectId } : undefined,
  dropItem: (data) => typeof data.objectId === "string" ? { type: "dropItem", objectId: data.objectId } : undefined,
  submitCode: (data) => typeof data.objectId === "string" && typeof data.code === "string"
    ? { type: "submitCode", objectId: data.objectId, code: data.code } : undefined,
  useKey: (data) => typeof data.objectId === "string" && typeof data.keyId === "string"
    ? { type: "useKey", objectId: data.objectId, keyId: data.keyId } : undefined,
  insertPiece: (data) => typeof data.objectId === "string" && typeof data.itemId === "string"
    ? { type: "insertPiece", objectId: data.objectId, itemId: data.itemId } : undefined,
  puzzleAction: (data) => {
    const action = decodePuzzleAction(data.action);
    if (typeof data.objectId === "string" && action) return { type: "puzzleAction", objectId: data.objectId, action };
  },
} satisfies { [T in MessageType]: Decoder<T> };

export function decodeClientMessage(raw: string): ClientMessage | undefined {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  const record = data as Record<string, unknown>;
  if (typeof record.type !== "string" || !Object.hasOwn(decoders, record.type)) return;
  const type = record.type as MessageType;
  return decoders[type](record);
}
