import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { loadRooms } from "./rooms.js";
import { Sessions } from "./sessions.js";
import type { Peer } from "./sessions.js";
import { SessionStore } from "./storage.js";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));

export interface ServerOptions {
  database: string;
  rooms: string;
}

export function createGameServer({ database, rooms: roomDirectory }: ServerOptions) {
  const rooms = loadRooms(roomDirectory);
  const store = new SessionStore(database);
  const sessions = new Sessions(store, rooms);
  const staticFiles = new Map([
    ["/", ["public/index.html", "text/html; charset=utf-8"]],
    ["/styles.css", ["public/styles.css", "text/css; charset=utf-8"]],
    ["/fonts/Kalam-Regular.ttf", ["public/fonts/Kalam-Regular.ttf", "font/ttf"]],
    ["/main.js", ["dist/browser/main.js", "text/javascript; charset=utf-8"]],
  ]);
  const roomList = JSON.stringify({ rooms: [...rooms.values()].map(({ id, size, durationSeconds }) => ({ id, size, durationSeconds })) });
  const server = createServer((request, response) => {
    const path = request.url?.split("?", 1)[0] ?? "";
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    if (path === "/api/rooms") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(roomList);
      return;
    }
    const file = staticFiles.get(path);
    if (!file) {
      response.writeHead(404).end("Not found");
      return;
    }
    try {
      const [location, mime] = file;
      const contents = readFileSync(resolve(projectRoot, location));
      response.writeHead(200, { "Content-Type": mime, "X-Content-Type-Options": "nosniff" }).end(contents);
    } catch (error) {
      console.error(error);
      response.writeHead(500).end("Could not load the game. Run npm run build first.");
    }
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 8192 });
  let closed = false;
  const activity = new Set<WebSocket>();
  server.on("upgrade", (request, socket, head) => {
    if (request.url !== "/ws" || !sameOrigin(request.headers.origin, request.headers.host)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, (connection) => sockets.emit("connection", connection));
  });
  sockets.on("connection", (connection: WebSocket) => {
    const peer: Peer = {
      send(message) {
        if (connection.readyState !== WebSocket.OPEN) return;
        if (connection.bufferedAmount > 1_048_576) {
          connection.terminate();
          return;
        }
        connection.send(JSON.stringify(message));
      },
      replace: () => connection.close(4001, "Opened in another tab"),
    };
    activity.add(connection);
    connection.on("pong", () => activity.add(connection));
    connection.on("error", (error) => console.warn("WebSocket:", error.message));
    connection.on("message", (data, binary) => {
      if (binary) {
        connection.close(1003, "Expected a JSON message");
        return;
      }
      try {
        sessions.receive(peer, data.toString());
      } catch (error) {
        console.error(error);
        peer.send({ type: "error", message: "The server could not complete the action." });
      }
    });
    connection.on("close", () => {
      activity.delete(connection);
      if (closed) return;
      try {
        sessions.disconnect(peer);
      } catch (error) {
        console.error(error);
      }
    });
  });
  const movement = setInterval(() => sessions.tick(), 50).unref();
  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!activity.delete(socket)) socket.terminate();
      else socket.ping();
    }
  }, 15_000).unref();

  return {
    server,
    close() {
      if (closed) return;
      closed = true;
      clearInterval(movement);
      clearInterval(heartbeat);
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
      server.close();
      store.close();
    },
  };
}

function sameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return (url.protocol === "http:" || url.protocol === "https:") && url.host === host;
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = resolve(process.env.ESCAPE_ROOM_DATA_DIR ?? resolve(projectRoot, "data"));
  const rooms = resolve(process.env.ESCAPE_ROOM_ROOMS_DIR ?? resolve(projectRoot, "rooms"));
  mkdirSync(data, { recursive: true });
  const game = createGameServer({ database: resolve(data, "sessions.sqlite"), rooms });
  const host = process.env.HOST ?? "127.0.0.1";
  const port = Number(process.env.PORT ?? 3000);
  game.server.on("error", (error) => {
    console.error(`Could not start the server: ${error.message}`);
    game.close();
    process.exitCode = 1;
  });
  game.server.listen(port, host, () => console.log(`Escape Room Sim is listening on http://${host}:${port}`));
  process.once("SIGINT", () => game.close());
  process.once("SIGTERM", () => game.close());
}
