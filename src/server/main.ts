import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGameServer } from "./game-server.js";

export { createGameServer } from "./game-server.js";
export type { ServerOptions } from "./game-server.js";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));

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
