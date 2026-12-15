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
  title?: string;
  brief?: string;
  completionMessage?: string;
}

export const OBJECT_TYPES = ["prop", "document", "surface-marking", "safe", "key", "door", "puzzle-piece"] as const;
export type ObjectType = typeof OBJECT_TYPES[number];
export type LockType = "code-lock" | "key-lock" | "item-socket" | PuzzleView["type"];

export interface VisualClue {
  src: string;
  label: string;
}

export interface JournalClue {
  objectId: string;
  content: string;
  visual?: VisualClue;
}

export type ToolCapability = "magnifier";
export type GridPoint = [number, number];

export const OVERLAY_ALIGNMENT_TOLERANCE = 0.08;

export interface OverlayPose {
  x: number;
  y: number;
  turn: number;
}

export interface OverlayRegistration {
  hole: GridPoint;
  stud: GridPoint;
}

export function transformOverlayPoint([u, v]: GridPoint, { x, y, turn }: OverlayPose): GridPoint {
  switch (turn) {
    case 1: return [x - v, y + u];
    case 2: return [x - u, y - v];
    case 3: return [x + v, y - u];
    default: return [x + u, y + v];
  }
}

export interface PuzzleChoice {
  id: string;
  label: string;
  visual?: VisualClue;
}

export interface SequenceSymbol extends PuzzleChoice {
  pulses: string;
}

export type PuzzleView =
  | { type: "visual-match"; choices: PuzzleChoice[]; selected?: string }
  | { type: "overlay-align"; itemId: string; grid: GridPoint; sheet: GridPoint; pose: OverlayPose; installed: boolean; registrations: OverlayRegistration[]; sheetVisual?: VisualClue }
  | { type: "symbol-sequence"; symbols: SequenceSymbol[]; signal: string[]; entries: string[]; length: number }
  | { type: "ordered-sockets"; items: PuzzleChoice[]; slots: (string | null)[] };

export type PuzzleAction =
  | { type: "select"; choiceId: string }
  | { type: "install"; itemId: string }
  | { type: "remove"; itemId: string; slot?: number }
  | { type: "transform"; pose: OverlayPose }
  | { type: "append"; symbolId: string }
  | { type: "undo" }
  | { type: "clear" }
  | { type: "place"; slot: number; itemId: string }
  | { type: "move"; fromSlot: number; slot: number; itemId: string }
  | { type: "submit" };

export const PUZZLE_INPUT_LIMIT = 32;

export interface ObjectView {
  id: string;
  type: ObjectType;
  template?: string;
  appearance?: ObjectAppearance;
  position: Vec3;
  rotation: Vec3;
  canBePickedUp: boolean;
  label?: string;
  text?: string;
  visual?: VisualClue;
  hasDetail?: boolean;
  tool?: ToolCapability;
  open?: boolean;
  lock?: { type: LockType; available: boolean; digits?: number; mount?: ObjectAnchor };
  puzzle?: PuzzleView;
}

export interface RoomStateView {
  objects: ObjectView[];
  heldItems: ObjectView[];
  clues: JournalClue[];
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
  | { type: "create"; roomId: string; name: string; timed?: boolean }
  | { type: "join"; code: string; name: string }
  | { type: "resume"; token: string }
  | { type: "recentSessionHosts"; tokens: string[] }
  | { type: "deleteSession"; token: string }
  | { type: "start" }
  | { type: "move"; position: Vec3; yaw: number }
  | { type: "inspect"; objectId: string; toolId?: string }
  | { type: "pickUpItem"; objectId: string }
  | { type: "dropItem"; objectId: string }
  | { type: "submitCode"; objectId: string; code: string }
  | { type: "useKey"; objectId: string; keyId: string }
  | { type: "insertPiece"; objectId: string; itemId: string }
  | { type: "puzzleAction"; objectId: string; action: PuzzleAction };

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
  | ({ type: "note" } & JournalClue)
  | { type: "itemPickedUp"; objectId: string; objectType: ObjectType; playerId: string; playerName: string }
  | { type: "recentSessionHosts"; hosts: (boolean | null)[] }
  | { type: "sessionDeleted"; code: string }
  | { type: "error"; message: string; request?: ClientMessage["type"]; field?: "joinCode" };
