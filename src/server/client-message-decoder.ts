import type { ClientMessage } from "../shared/protocol.js";

type MessageType = ClientMessage["type"];
type MessageOf<T extends MessageType> = Extract<ClientMessage, { type: T }>;
type Decoder<T extends MessageType> = (data: Record<string, unknown>) => MessageOf<T> | undefined;

export function isRejoinToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{32}$/.test(token);
}

const decoders = {
  create: (data) => typeof data.roomId === "string" && typeof data.name === "string"
    ? { type: "create", roomId: data.roomId, name: data.name } : undefined,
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
  inspect: (data) => typeof data.objectId === "string" ? { type: "inspect", objectId: data.objectId } : undefined,
  pickUpItem: (data) => typeof data.objectId === "string" ? { type: "pickUpItem", objectId: data.objectId } : undefined,
  dropItem: (data) => typeof data.objectId === "string" ? { type: "dropItem", objectId: data.objectId } : undefined,
  submitCode: (data) => typeof data.objectId === "string" && typeof data.code === "string"
    ? { type: "submitCode", objectId: data.objectId, code: data.code } : undefined,
  useKey: (data) => typeof data.objectId === "string" && typeof data.keyId === "string"
    ? { type: "useKey", objectId: data.objectId, keyId: data.keyId } : undefined,
  insertPiece: (data) => typeof data.objectId === "string" && typeof data.itemId === "string"
    ? { type: "insertPiece", objectId: data.objectId, itemId: data.itemId } : undefined,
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
