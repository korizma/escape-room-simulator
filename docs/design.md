# Escape Room Sim

Write simple 3D escape rooms by hand or generate them with code, then play them together in the browser. The room format is documented in [JSON Room Design](room-format.md).

## V1 goals

- [ ] **Play in the browser.** The frontend renders the room and handles first-person controls. The backend loads the room file and synchronizes player positions and puzzle state.
- [ ] **See other players.** Players in the same session see each other move as colored capsules with names above them.

Each code lock uses at least one clue. Each key lock uses exactly one physical key.

## Visual defaults

Use off-white as the primary UI color, with warm dark backgrounds and muted brass for keys. Define the UI colors as CSS variables and use the same palette for the room's flat-color materials.

| Color | Hex | Use |
| --- | --- | --- |
| Off-white | `#F2E8D8` | Main text, primary buttons, notes, and keypad digits |
| Espresso | `#211915` | Loading and menu backgrounds, button text, and note text |
| Dark walnut | `#392B25` | Floor, ceiling, props, and the exit door |
| Warm brown | `#594437` | Walls |
| Muted brass | `#C79D58` | Keys |

| Element | Appearance |
| --- | --- |
| Floor, walls, and ceiling | Flat surfaces generated from the room dimensions |
| Prop | Walnut stand or inset cabinet with brass fittings |
| Key | Small brass-colored ring with a short stem |
| Note | Off-white paper with dark text; fixed notices have walnut frames |
| Surface marking | Off-white text or symbols on a wall, floor, or ceiling |
| Code lock | Small keypad with an off-white digit display |
| Exit door | Paneled walnut door with brass hardware |

At zero rotation, an object's front faces positive Z.

Use compact, contextual prompts during play so players can see the room. [OpenAI Game UI Frontend skill](https://github.com/openai/plugins/blob/main/plugins/game-studio/skills/game-ui-frontend/SKILL.md)

Show the inventory in a row of nine numbered, transparent slots at the bottom of the screen. Use a thicker outline on the active slot and show its item model near the lower-right edge of the room view. Use simple menus with raised buttons and show clues on paper cards when reading them or opening the journal.

## Implementation

### Browser and server

Use TypeScript on both sides. Three.js renders the room in the browser. The browser handles first-person controls and collision with walls and solid props. It renders other players as interpolated capsules labeled with their display names. A Node.js server hosts the game and uses WebSockets for player movement and puzzle interactions.

The server loads local room JSON files and validates the dimensions, spawn points, object types, lock mechanisms, and references between objects and puzzles. The host chooses from the valid rooms when creating a session. The server sends the browser the geometry and object data it needs to render. It sends available surface markings for display and returns note text when a player inspects an available note. Lock answers stay on the server as strings, so `0427` retains its leading zero.

### Loading screen

Show a plain espresso screen with one centered off-white label, **Loading…**, while the browser joins the session, applies the snapshot, and builds the scene. Replace the label with an off-white **Enter room** button when that player's scene is ready. The click activates first-person controls. Reuse the screen during reconnects and show **Retry** if the connection fails.

### Reusable object catalog

Room authors reference object templates for appearance, dimensions, collision, pickup defaults, and named placement anchors. Separate lock presets reuse numeric keypads, keyholes, and item sockets on cabinets, safes, and doors. Room instances supply clue content, answers, and puzzle connections.

The [first catalog](ui/object-catalog/README.md) follows the existing archive palette and includes paper clues, wall notices, markings, keys, puzzle tiles, cabinets, safes, doors, and plain props. Its visual reference sheet guides lightweight procedural models. JSON catalog files can extend templates to create variations without changing the renderer. New models and interaction mechanics require code.

Resolve templates and placement anchors before saving the room definition in a session, so catalog edits apply to new sessions while existing sessions preserve their appearance and logic. The original room format remains supported. See [the authoring format](room-format.md) for template IDs, placement anchors, and customization examples.

### Materials and textures

The renderer maps the floor, walls, ceiling, props, safes, and doors to named material slots with flat-color defaults. Generate texture coordinates on room surfaces at a consistent scale per meter so patterns can repeat at the same size across different room dimensions. A future room theme can supply textures through those slots while geometry, collision, and puzzle behavior stay independent of materials.

When themes are added, apply decorative textures as they finish loading and use the flat colors as fallbacks. Render notes, surface markings, and keypad digits separately from decorative textures so clues stay readable with the defaults.

### Joining and rejoining

The host creates a session and shares a short join code or an invite link. An invite link fills in the code on the lobby form. The guest enters a display name and joins. The session menu offers a separate private rejoin link for each player identity. Save that link to resume from another browser.

The room's spawn count sets the number of participants. Each participant keeps their assigned spawn slot while disconnected, so they can always rejoin. On the same browser profile, **Recent sessions** lists each saved identity with its room, player name, and code. **Resume** uses that player's saved link. Refreshing an open room also uses the private link.

Sessions have no inactivity timeout. Store the join code, room definition used at creation, player identities and spawn assignments, and puzzle state in SQLite. This lets players rejoin with progress intact after everyone leaves, after a server restart, or after the room JSON is edited. A returning player starts at their assigned spawn. Completed sessions remain accessible and show their final state.

### Synchronization and puzzle rules

On join or rejoin, send a snapshot with the room view, current puzzle state, and connected players. Afterwards, relay player positions and facing independently of puzzle updates. The server checks movement against the room bounds and uses the latest accepted position to check interaction range.

The crosshair selects objects within reach. Give notes and keys a small margin around the aim point and highlight the selected target. An object must be visible and within reach to get the extra margin.

The browser sends actions such as `inspect`, `submitCode`, `pickUpItem`, and `useKey`, each targeting an object. The server checks interaction range, object or puzzle availability, and any required key ownership. Apply each successful puzzle change to the shared state in one SQLite transaction, then broadcast the updated puzzle state to all players. If two players try to pick up the same object, the first accepted pickup gets it.

- Reading or collecting a clue adds it once to the team's clue journal. Any player can reopen those clues with **J** or the journal button. Save discoveries with the rest of the session so the journal is available after a rejoin or restart.
- For a code lock, `requiredClues` links the lock to the clues that explain its answer. Any player can submit the code once the lock is available, even if another player read the clue. The server compares the exact digit string.
- Opening a container makes any key inside accessible. A pickup puts the object in the holder's inventory, removes it from the room for everyone, and tells the team who picked it up. The bar displays the first nine items in pickup order. Press **1–9** or click a slot to select it, then press **E** at a lock to use the selected key. With an empty slot selected, **E** uses the only held key or opens a picker if the player holds multiple keys. The picker can include keys beyond the first nine items. A full inventory can still take keys and read clues. Held items return to their pickup spots on disconnect or server restart.
- Solving a lock opens its object and activates its `reveals` target, if present. Opening the example safe exposes the key and activates the exit puzzle. Unlocking the exit completes the room for everyone immediately.

## First milestone

1. Load the example room from JSON. Verify that the loading screen shows **Enter room** once the scene is ready, then walk around with first-person controls and collision.
2. Create a session in one browser tab and open its invite link in a second tab. Verify that the join code is filled in and that both players see each other's movements and names.
3. Have one player inspect the note with the aim point slightly off its edge. Have the other read it from the journal and enter `0427`. Verify that both see the safe open and the key appear. Pick up the key and verify that it appears in the holder's inventory, both players see who took it, and pressing **1–9** highlights the corresponding slot.
4. Have the key holder return to the lobby and select **Resume**. Verify that the safe stays open, the key returns to the safe, and the discovered clue stays in the journal.
5. Close both tabs and restart the server before using the key. Rejoin the two identities from **Recent sessions** or their private links. Verify that the safe and journal persisted, unlock the exit, and confirm that a later rejoin shows the completed room.

## Leave for later

Graphical room editor, custom room shapes, progression between rooms, switch puzzles, room themes and textures, custom models, and online room publishing.
