# Escape Room Sim

Run locally with Node.js 22.13 or newer.

```sh
npm install
npm run check
npm test
npm run build
npm start
```

Open [localhost:3000](http://localhost:3000) in a desktop browser with WebGL 2. Create a session and enter the room. Press **Esc** to copy the invite link or join code from the session menu. Open the invite link in a second tab and enter a different display name. Move with **WASD**, look with the mouse, press **E** to interact, and press **J** to read clues your team has discovered.

Press **E** to pick up loose items or read fixed clues. Press **1–9** or click a slot to select an item, **Space** to inspect it, and **Q** to drop it for anyone to pick up. Select the matching key to hold it, then press **E** at a key lock to unlock it. Use the selected puzzle piece at a socket the same way. All items, including keys, use one of the nine inventory slots; drop an item before picking up another when full. The shared journal keeps the clues your team reads or collects.

Select **→** next to a recent session to return as a player from this browser. The session menu also shows your private rejoin link, which you can save to resume from another browser. The server stores sessions and discovered clues in `data/sessions.sqlite`.

Put room JSON files in `rooms/` and restart the server to load them. Reference built-in objects with `template`, attach reusable lock presets, and place clues on named furniture anchors. Add object variations as JSON files in `catalog/`. See [the room format](docs/room-format.md), [the object catalog](http://localhost:3000/catalog/), and [the V1 design](docs/design.md).

The playable Sherlock Holmes room is [The Silent Dispatch](docs/rooms/sherlock-holmes-plan.md), with an original storyline, visual puzzles, multiplayer solve state, local artwork, and downloaded object references.

The server binds to `127.0.0.1` by default. To play from another device on the local network, run `HOST=0.0.0.0 npm start` and open the host machine's address on port 3000. Set `PORT`, `ESCAPE_ROOM_DATA_DIR`, or `ESCAPE_ROOM_ROOMS_DIR` to override those defaults.

## Repository layout

| Path | Contents |
| --- | --- |
| `src/client/` | Browser controls, interactions, and Three.js rendering |
| `src/server/` | HTTP and WebSocket server, puzzles, sessions, and storage |
| `src/shared/` | Shared protocol types and room geometry |
| `public/` | Game HTML, styles, and licensed fonts |
| `rooms/` | Playable room definitions |
| `catalog/` | Reusable object and lock variations |
| `docs/` | Game design, room format, and UI references |
| `dist/` | Generated bundles, ignored by Git |
| `data/` | Local session database, ignored by Git |

## UI design references

- [`docs/ui/object-catalog/`](docs/ui/object-catalog/README.md) contains the first reusable object collection, its generated visual reference, and a browser preview with authoring examples.
- [`docs/ui/template-references/`](docs/ui/template-references/README.md) holds the proposed autumn UI direction, including the mood board, colour palette, reusable components, and screen examples. Open the component sheet and screen examples in a browser to review them.
- [`docs/ui/screenshots/`](docs/ui/screenshots/) contains screenshots captured in the game, including the lobby, in-game popups, and result screens. Use them as a baseline when reviewing the design references.
