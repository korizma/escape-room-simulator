import type { ObjectAnchor, ObjectAppearance } from "./object-catalog.js";
import { getDefaultAppearance } from "./object-catalog.js";

export type Vec3 = [number, number, number];

export interface RoomSize {
  width: number;
  depth: number;
  height: number;
}

export interface RoomInfo {
  id: string;
  size: RoomSize;
  durationSeconds?: number;
}

export const OBJECT_TYPES = ["prop", "document", "surface-marking", "safe", "key", "door", "puzzle-piece"] as const;
export type ObjectType = typeof OBJECT_TYPES[number];
export type LockType = "code-lock" | "key-lock" | "item-socket";

export interface ObjectView {
  id: string;
  type: ObjectType;
  template?: string;
  appearance?: ObjectAppearance;
  position: Vec3;
  rotation: Vec3;
  canBePickedUp: boolean;
  text?: string;
  open?: boolean;
  lock?: { type: LockType; available: boolean; digits?: number; mount?: ObjectAnchor };
}

export interface RoomStateView {
  objects: ObjectView[];
  heldItems: ObjectView[];
  clues: { objectId: string; content: string }[];
  complete: boolean;
  remainingMs?: number;
  expired?: boolean;
}

export interface PlayerView {
  id: string;
  name: string;
  color: string;
  position: Vec3;
  yaw: number;
}

export const PLAYER_RADIUS = 0.24;
export const INTERACTION_RANGE = 2.3;
export const INVENTORY_SLOT_COUNT = 9;
export const PUZZLE_PIECE_SIZE: Vec3 = getDefaultAppearance("puzzle-piece").size;

export type ClientMessage =
  | { type: "create"; roomId: string; name: string }
  | { type: "join"; code: string; name: string }
  | { type: "resume"; token: string }
  | { type: "recentSessionHosts"; tokens: string[] }
  | { type: "deleteSession"; token: string }
  | { type: "start" }
  | { type: "move"; position: Vec3; yaw: number }
  | { type: "inspect"; objectId: string }
  | { type: "pickUpItem"; objectId: string }
  | { type: "dropItem"; objectId: string }
  | { type: "submitCode"; objectId: string; code: string }
  | { type: "useKey"; objectId: string; keyId: string }
  | { type: "insertPiece"; objectId: string; itemId: string };

export type ServerMessage =
  | {
      type: "snapshot";
      code: string;
      rejoinToken: string;
      room: RoomInfo;
      player: PlayerView;
      players: PlayerView[];
      state: RoomStateView;
    }
  | { type: "players"; players: PlayerView[] }
  | { type: "state"; state: RoomStateView }
  | { type: "note"; objectId: string; content: string }
  | { type: "itemPickedUp"; objectId: string; objectType: ObjectType; playerId: string; playerName: string }
  | { type: "recentSessionHosts"; hosts: (boolean | null)[] }
  | { type: "sessionDeleted"; code: string }
  | { type: "error"; message: string; request?: ClientMessage["type"]; field?: "joinCode" };
