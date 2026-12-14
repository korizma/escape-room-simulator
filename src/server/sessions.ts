import { PLAYER_RADIUS } from "../shared/protocol.js";
import type { ClientMessage, PlayerView, ServerMessage } from "../shared/protocol.js";
import { interact, viewState } from "./puzzles.js";
import type { Progress } from "./puzzles.js";
import type { RoomDefinition } from "./rooms.js";
import type { Participant, SavedSession, SessionStore } from "./storage.js";

export interface Peer {
  send(message: ServerMessage): void;
  replace(): void;
}

interface LivePlayer {
  peer: Peer;
  view: PlayerView;
}

interface LiveSession extends SavedSession {
  players: Map<string, LivePlayer>;
  moved: boolean;
}

const PLAYER_COLORS = ["#e39c70", "#84c3ba", "#bf9edb", "#e4cc78", "#94b9e0", "#db95a6"];

function parseMessage(raw: string): ClientMessage | undefined {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  const { type, roomId, name, code, token, position, yaw, objectId, keyId } = data as Record<string, unknown>;
  switch (type) {
    case "create":
      if (typeof roomId === "string" && typeof name === "string") return { type, roomId, name };
      break;
    case "join":
      if (typeof code === "string" && typeof name === "string") return { type, code, name };
      break;
    case "resume":
      if (typeof token === "string") return { type, token };
      break;
    case "move":
      if (Array.isArray(position) && position.length === 3 && position.every(Number.isFinite) &&
          typeof yaw === "number" && Number.isFinite(yaw)) {
        return { type, position: [position[0], position[1], position[2]], yaw };
      }
      break;
    case "inspect":
    case "pickUpKey":
      if (typeof objectId === "string") return { type, objectId };
      break;
    case "submitCode":
      if (typeof objectId === "string" && typeof code === "string") return { type, objectId, code };
      break;
    case "useKey":
      if (typeof objectId === "string" && typeof keyId === "string") return { type, objectId, keyId };
      break;
  }
}

export class Sessions {
  private sessions = new Map<string, LiveSession>();
  private bindings = new Map<Peer, { session: LiveSession; player: LivePlayer }>();

  constructor(private store: SessionStore, private rooms: Map<string, RoomDefinition>) {}

  receive(peer: Peer, raw: string): void {
    const message = parseMessage(raw);
    if (!message) {
      peer.send({ type: "error", message: "Invalid message." });
      return;
    }
    const fail = (reason: string) => peer.send({ type: "error", message: reason, request: message.type });
    const binding = this.bindings.get(peer);
    if (message.type === "resume" || message.type === "join" || message.type === "create") {
      if (binding) return fail("You already joined a room.");
      if (message.type === "resume") {
        const participant = /^[A-Za-z0-9_-]{32}$/.test(message.token) && this.store.resume(message.token);
        const saved = participant && this.session(participant.code);
        if (!participant || !saved) return fail("This rejoin link is invalid.");
        this.attach(peer, saved, participant, message.token);
        return;
      }
      const name = message.name.trim();
      if (name.length < 1 || name.length > 24) return fail("Enter a name between 1 and 24 characters.");
      if (message.type === "create") {
        const room = this.rooms.get(message.roomId);
        if (!room) return fail("This room is unavailable.");
        const { participant, token, ...saved } = this.store.create(room, name);
        this.attach(peer, { ...saved, players: new Map(), moved: false }, participant, token);
        return;
      }
      const code = message.code.trim().toUpperCase();
      const saved = this.session(code);
      if (!saved) return fail("That join code was not found.");
      const issued = this.store.join(code, name, saved.room.spawns.length);
      if (!issued) return fail("This session is full. Use your private link if you have already joined.");
      this.attach(peer, saved, issued.participant, issued.token);
      return;
    }
    if (!binding) return fail("Join a session first.");
    const { session, player } = binding;
    if (message.type === "move") {
      const [x, y, z] = message.position;
      const { width, depth } = session.room.size;
      if (!session.progress.complete && y === 0 && x >= PLAYER_RADIUS - 0.001 && x <= width - PLAYER_RADIUS + 0.001 &&
          z >= PLAYER_RADIUS - 0.001 && z <= depth - PLAYER_RADIUS + 0.001) {
        player.view.position = message.position;
        player.view.yaw = message.yaw % (2 * Math.PI);
        session.moved = true;
      }
      return;
    }
    const outcome = interact(session.room, session.progress, player.view.id, player.view.position, message);
    if ("error" in outcome) return fail(outcome.error);
    if ("note" in outcome) {
      peer.send({ type: "note", objectId: message.objectId, content: outcome.note });
      return;
    }
    this.updateProgress(session, outcome.progress);
  }

  disconnect(peer: Peer): void {
    const binding = this.bindings.get(peer);
    if (!binding) return;
    this.bindings.delete(peer);
    const { session, player } = binding;
    session.players.delete(player.view.id);
    const held = session.progress.held.filter(({ playerId }) => playerId !== player.view.id);
    if (held.length !== session.progress.held.length) this.updateProgress(session, { ...session.progress, held });
    if (session.players.size === 0) this.sessions.delete(session.code);
    else this.sendPlayers(session);
  }

  tick(): void {
    for (const session of this.sessions.values()) {
      if (session.moved) this.sendPlayers(session);
    }
  }

  private session(code: string): LiveSession | undefined {
    const live = this.sessions.get(code);
    if (live) return live;
    const saved = this.store.get(code);
    if (saved) return { ...saved, players: new Map(), moved: false };
  }

  private attach(peer: Peer, session: LiveSession, participant: Participant, token: string): void {
    const { id, name, seat } = participant;
    const old = session.players.get(id);
    if (old) {
      this.disconnect(old.peer);
      old.peer.replace();
    }
    const player: LivePlayer = {
      peer,
      view: {
        id,
        name,
        position: session.room.spawns[seat],
        yaw: 0,
        color: PLAYER_COLORS[seat % PLAYER_COLORS.length],
      },
    };
    session.players.set(id, player);
    this.sessions.set(session.code, session);
    this.bindings.set(peer, { session, player });
    peer.send({
      type: "snapshot",
      code: session.code,
      rejoinToken: token,
      room: { id: session.room.id, size: session.room.size },
      player: player.view,
      players: this.otherPlayers(session, id),
      state: viewState(session.room, session.progress, id),
    });
    this.sendPlayers(session, id);
  }

  private otherPlayers(session: LiveSession, playerId: string): PlayerView[] {
    return [...session.players.values()].filter(({ view }) => view.id !== playerId).map(({ view }) => view);
  }

  private sendPlayers(session: LiveSession, except?: string): void {
    session.moved = false;
    for (const { view, peer } of session.players.values()) {
      if (view.id !== except) peer.send({ type: "players", players: this.otherPlayers(session, view.id) });
    }
  }

  private updateProgress(session: LiveSession, progress: Progress): void {
    this.store.save(session.code, progress);
    session.progress = progress;
    for (const { view, peer } of session.players.values()) {
      peer.send({ type: "state", state: viewState(session.room, progress, view.id) });
    }
  }
}
