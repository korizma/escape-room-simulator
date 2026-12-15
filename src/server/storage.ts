import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { startProgress } from "./puzzles.js";
import type { Progress } from "./puzzles.js";
import type { RoomDefinition } from "./rooms.js";

export interface SavedSession {
  code: string;
  room: RoomDefinition;
  progress: Progress;
}

export interface Participant {
  id: string;
  code: string;
  name: string;
  seat: number;
}

interface IssuedParticipant {
  participant: Participant;
  token: string;
}

const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function joinCode(): string {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class SessionStore {
  private db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS sessions (
        code TEXT PRIMARY KEY,
        room TEXT NOT NULL,
        progress TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL REFERENCES sessions(code),
        name TEXT NOT NULL,
        seat INTEGER NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        UNIQUE (code, seat)
      );
      UPDATE sessions
      SET progress = json_set(progress, '$.held', json('[]'))
      WHERE json_array_length(progress, '$.held') > 0;
    `);
  }

  create(room: RoomDefinition, name: string): SavedSession & IssuedParticipant {
    return this.transaction(() => {
      const progress = startProgress(room);
      const insert = this.db.prepare("INSERT INTO sessions (code, room, progress) VALUES (?, ?, ?) ON CONFLICT (code) DO NOTHING");
      const serializedRoom = JSON.stringify(room);
      const serializedProgress = JSON.stringify(progress);
      let code: string;
      do {
        code = joinCode();
      } while (insert.run(code, serializedRoom, serializedProgress).changes === 0);
      return { code, room, progress, ...this.addParticipant(code, name, 0) };
    });
  }

  get(code: string): SavedSession | undefined {
    const row = this.db.prepare("SELECT room, progress FROM sessions WHERE code = ?").get(code);
    if (!row) return;
    const progress = JSON.parse(String(row.progress)) as Omit<Progress, "inspected"> & { inspected?: string[] };
    return { code, room: JSON.parse(String(row.room)), progress: { ...progress, inspected: progress.inspected ?? [] } };
  }

  join(code: string, name: string, capacity: number): IssuedParticipant | undefined {
    return this.transaction(() => {
      const rows = this.db.prepare("SELECT seat FROM participants WHERE code = ? ORDER BY seat").all(code);
      if (rows.length >= capacity) return;
      const seats = new Set(rows.map(({ seat }) => Number(seat)));
      let seat = 0;
      while (seats.has(seat)) seat++;
      return this.addParticipant(code, name, seat);
    });
  }

  resume(token: string): Participant | undefined {
    const row = this.db.prepare("SELECT id, code, name, seat FROM participants WHERE token_hash = ?").get(digest(token));
    if (!row) return;
    return { id: String(row.id), code: String(row.code), name: String(row.name), seat: Number(row.seat) };
  }

  deleteOwnedSession(token: string): string | undefined {
    return this.transaction(() => {
      const participant = this.resume(token);
      if (participant?.seat !== 0) return;
      const { code } = participant;
      this.db.prepare("DELETE FROM participants WHERE code = ?").run(code);
      this.db.prepare("DELETE FROM sessions WHERE code = ?").run(code);
      return code;
    });
  }

  save(code: string, progress: Progress): void {
    this.db.prepare("UPDATE sessions SET progress = ? WHERE code = ?").run(JSON.stringify(progress), code);
  }

  close(): void {
    this.db.close();
  }

  private addParticipant(code: string, name: string, seat: number): IssuedParticipant {
    const id = randomUUID();
    const token = randomBytes(24).toString("base64url");
    this.db.prepare("INSERT INTO participants (id, code, name, seat, token_hash) VALUES (?, ?, ?, ?, ?)")
      .run(id, code, name, seat, digest(token));
    return { participant: { id, code, name, seat }, token };
  }

  private transaction<T>(write: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = write();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}
