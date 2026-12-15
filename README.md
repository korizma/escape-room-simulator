# Escape Room Sim

Run locally with Node.js 22.13 or newer.

```sh
npm install
npm run build
npm start
```

Open [localhost:3000](http://localhost:3000) in a desktop browser with WebGL 2. Create a session and enter the room. Press **Esc** to copy the invite link or join code from the session menu. Open the invite link in a second tab and enter a different display name. Move with **WASD**, look with the mouse, press **E** to interact, and press **J** to read clues your team has discovered.

Press **E** to pick up loose items or read fixed clues. Press **1–9** or click a slot to select an item, **Space** to inspect it, and **Q** to drop it for anyone to pick up. Press **E** at a lock or socket to use a key or insert a puzzle piece. The shared journal keeps the clues your team reads or collects.

Select **→** next to a recent session to return as a player from this browser. The session menu also shows your private rejoin link, which you can save to resume from another browser. The server stores sessions and discovered clues in `data/sessions.sqlite`.

Put room JSON files in `rooms/` and restart the server to load them. See [the room format](json_room_design.md) and [the V1 design](design.md).

The server binds to `127.0.0.1` by default. To play from another device on the local network, run `HOST=0.0.0.0 npm start` and open the host machine's address on port 3000. Set `PORT`, `ESCAPE_ROOM_DATA_DIR`, or `ESCAPE_ROOM_ROOMS_DIR` to override those defaults.

## UI design references

- [`ui/template-references/`](ui/template-references/README.md) holds the proposed autumn UI direction, including the mood board, colour palette, reusable components, and screen examples. Open the component sheet and screen examples in a browser to review them.
- [`ui-look/`](ui-look/) contains screenshots captured in the game, including the lobby, in-game popups, and result screens. Use them as a baseline when reviewing the design references.
