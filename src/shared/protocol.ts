export type Vec3 = [number, number, number];

export interface RoomSize {
  width: number;
  depth: number;
  height: number;
}

export interface RoomInfo {
  id: string;
  size: RoomSize;
}

export const OBJECT_TYPES = ["prop", "document", "surface-marking", "safe", "key", "door"] as const;
export type ObjectType = typeof OBJECT_TYPES[number];

export interface ObjectView {
  id: string;
  type: ObjectType;
  position: Vec3;
  rotation: Vec3;
  text?: string;
  open?: boolean;
  lock?: { type: "code-lock" | "key-lock"; available: boolean; digits?: number };
}

export interface RoomStateView {
  objects: ObjectView[];
  heldKeys: string[];
  complete: boolean;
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

export type ClientMessage =
  | { type: "create"; roomId: string; name: string }
  | { type: "join"; code: string; name: string }
  | { type: "resume"; token: string }
  | { type: "move"; position: Vec3; yaw: number }
  | { type: "inspect"; objectId: string }
  | { type: "pickUpKey"; objectId: string }
  | { type: "submitCode"; objectId: string; code: string }
  | { type: "useKey"; objectId: string; keyId: string };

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
  | { type: "error"; message: string; request?: ClientMessage["type"] };
