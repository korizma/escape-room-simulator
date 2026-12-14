# Escape Room Sim

Run locally with Node.js 22.13 or newer.

```sh
npm install
npm run build
npm start
```

Open [localhost:3000](http://localhost:3000) in a desktop browser with WebGL 2. Create a session and enter the room. Press **Esc** to open the session menu and copy the join code. Use the code in a second tab to join as another player. Move with **WASD**, look with the mouse, and press **E** to interact.

The session menu also shows your private rejoin link. Save it to keep access to your player after closing the tab. The server stores sessions in `data/sessions.sqlite`.

Put room JSON files in `rooms/` and restart the server to load them. See [the room format](json_room_design.md) and [the V1 design](design.md).

The server binds to `127.0.0.1` by default. To play from another device on the local network, run `HOST=0.0.0.0 npm start` and open the host machine's address on port 3000. Set `PORT`, `ESCAPE_ROOM_DATA_DIR`, or `ESCAPE_ROOM_ROOMS_DIR` to override those defaults.
