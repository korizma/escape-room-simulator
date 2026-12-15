# Sherlock Holmes room: The Silent Dispatch

Status: implemented and regression-tested. This document records the completed design and implementation of the playable room.

## Room brief

| Item | Decision |
| --- | --- |
| Room ID / future file | `sherlock-holmes-silent-dispatch` / `rooms/sherlock-holmes.json` |
| Setting | An original Sherlock Holmes case in the study at 221B Baker Street, London, autumn 1890 |
| Players | 1–4; every interaction must be possible alone |
| Target length | 30–40 minutes; optional 40-minute timer, with untimed play supported |
| Main activity | Observe small physical details, compare evidence, reconstruct a route, decode a signal, combine findings |
| Puzzle count | Four new puzzle types, followed by the existing key-lock escape |
| Visual direction | Walnut, aged brass, ivory paper, bottle-green accents, a dark red dispatch box, warm desk light and fog beyond the window |
| Reading budget | One short opening note; puzzle captions of at most five words; diagrams carry the solutions |

This is an original case using Holmes, Watson and Baker Street. All puzzle illustrations, symbols and dialogue are newly authored. The downloaded photographs are modeling and atmosphere references; clue art must be drawn specifically for the solutions below.

## Storyline

A stolen diplomatic dispatch has passed through three London meeting places. Holmes recovered the courier's locked dispatch box, brought it to Baker Street, and followed the courier's accomplice. He left his route reconstruction and intercepted telegraph signal for Watson's assistants: the players.

Holmes's security latch clicks shut behind the team. His spare latch key is secured inside the dispatch box with the recovered papers. The team must finish his investigation, open the box, and bring the dispatch to Watson before the midnight handoff. No Sherlock knowledge or real London geography is required.

Opening note, on the desk:

> Holmes followed the thief. Recover the dispatch. Bring it to Watson before midnight. — W.

The room tells the rest through objects: a muddy boot impression beside comparison cards, a tracing sheet missing from a map, an intercepted signal on a telegraph strip, and a box bearing three empty tile recesses. Opening the box records the recovered dispatch in the shared journal and exposes the exit key. Unlocking the study door completes the room with **“Dispatch secured. Watson awaits.”**

## Play space and first impressions

Use an approximately 8 × 6 × 3 m rectangular room. Follow the coordinate conventions in [room-format.md](../room-format.md). Keep the center clear and the working surfaces within ordinary interaction range.

| Zone | Placement / purpose |
| --- | --- |
| Entry, south wall | Existing wooden door and four unobstructed spawn positions; the keyhole matches the key found later |
| Investigation desk, west wall | Magnifying glass, footprint tray, three comparison cards and an evidence drawer; the opening note sits here |
| Map station, north wall | A waist-high London map board with three registration studs, a sliding tracing sheet workspace and a drawer |
| Telegraph table, east wall | Telegraph key and sounder, captive message strip, three-entry pictogram legend and a small reward drawer |
| Dispatch stand, northeast | The red box and its three left-to-right tile recesses; enough space for another player to pass |
| Fireplace and shelves, northwest | Atmospheric scenery from the room/table references; books and a cold fireplace built from simple geometry |

Light the lens, map, telegraph lever and box latch to make the available activities apparent. Keep clues readable without shadows, reflections, sound or color discrimination. Decorative books, papers and fireplace pieces should not compete with interactable objects. A violin, pipe and coat stand are optional polish after the complete puzzle chain works.

## Puzzle flow

```mermaid
flowchart LR
    Start[Enter the study] --> P1[P1: Compare boot evidence]
    Start --> P3[P3: Decode the telegraph]
    P1 --> Moon[Moon tile + tracing sheet]
    Moon --> P2[P2: Align the London map]
    P2 --> Map[Crown tile + place-to-symbol mapping]
    P3 --> Signal[Anchor tile + ordered places]
    Map --> P4[P4: Arrange the dispatch tiles]
    Signal --> P4
    Moon --> P4
    P4 --> Papers[Dispatch recorded + exit key exposed]
    Papers --> Exit[Use key at study door]
```

P1/P2 and P3 can be investigated independently. Their results remain in the shared journal so teammates can compare discoveries and one player can finish without memorizing them.

## P1 — The worn heel

**New clue type:** magnified visual evidence. **New puzzle type:** visual comparison (`visual-match`).

The desk holds one muddy right-boot impression and three reference cards, identified by moon, crown and anchor emblems. Each card shows a sole drawing. A magnifying-glass silhouette embossed on the tray suggests using the nearby tool. Inspecting the tray with the magnifier selected opens a large, pannable close-up with two visible wear details.

| Evidence / card | Outer heel nail | Sole cut |
| --- | --- | --- |
| Recovered impression | One missing at the outer-right edge | Diagonal cut near the toe |
| Moon card | Same missing nail | Same diagonal cut |
| Crown card | Same missing nail | No cut |
| Anchor card | All nails present | Same diagonal cut |

All drawings share a toe-up orientation; show a small toe arrow so imprint mirroring is never part of the puzzle. The missing nail and cut must be recognizable as shapes at enlarged size. Clicking a card selects it; pressing the tray's comparison seal commits the choice.

**Solution:** select the moon card. Require both details for the intended deduction. A correct match opens the evidence drawer, exposing `moon-tile` and `route-tracing-sheet`. A wrong match leaves the drawer closed and preserves inspection progress. Do not consume the magnifier or punish attempts.

**Journal:** the recovered close-up and the selected matching drawing, with a moon emblem. **Caption:** “Compare the wear.”

**Implementation boundary:** lens movement and zoom are local UI state. The server validates selected tool ownership and target visibility before recording the detail discovery. The comparison action is evaluated on the server; opening the drawer is one persistent solve.

## P2 — The missing route

**New clue type:** layered diagram. **New puzzle type:** translation and quarter-turn alignment (`overlay-align`).

Place the tracing sheet from P1 on the map board. Slide it in whole grid steps and rotate it in 90° steps. Three differently shaped holes—circle, triangle and square—must align with corresponding brass studs. The sheet cannot flip or scale. Provide drag controls plus arrow buttons/keys and a rotate button so precision dragging is unnecessary.

The board uses a 9-column × 7-row authoring grid, with coordinates increasing right and up. The illustrated map is stylized; the grid is a subtle drafting guide. The tracing sheet occupies local coordinates `0..3` on both axes. Its target transform is **90° counterclockwise, then translate by `(4, 1)`**, meaning `(u, v) → (4 - v, 1 + u)`.

| Feature | Sheet-local position | Correct board position |
| --- | --- | --- |
| Circle registration hole | `(0, 0)` | `(4, 1)` |
| Triangle registration hole | `(2, 0)` | `(4, 3)` |
| Square registration hole | `(0, 3)` | `(1, 1)` |
| First viewing window | `(1, 1)` | `(3, 2)`: bridge + moon |
| Second viewing window | `(3, 1)` | `(3, 4)`: wharf + anchor |
| Third viewing window | `(1, 2)` | `(2, 2)`: station + crown |

Draw a bridge, wharf and station beside their corresponding emblems at those three board positions. The windows frame those pairs only at the intended alignment. Distractor streets and symbols must not create another valid three-hole alignment. The historical map photograph supplies paper and street-map style; the actual clue is this original, simplified map.

**Solution:** align all three registration holes, then press the map's clasp. The map drawer opens and exposes `crown-tile`. The aligned overlay stays attached to the board. Record the framed **bridge → moon, wharf → anchor, station → crown** pairs in the journal.

**Caption:** “Match all three pins.”

**Implementation boundary:** a player must hold the sheet to install it. The first accepted installation transfers it from inventory to the board. Installation, removal before solving, snapped transforms and the solved pose persist and synchronize. The server accepts only legal grid positions and quarter turns; it computes alignment itself. After solving, the sheet stays fixed and cannot be removed.

## P3 — The intercepted signal

**New clue type:** replayable signal with a visual transcript. **New puzzle type:** ordered pictogram input (`symbol-sequence`).

The telegraph's captive paper strip already shows three separated pulse groups. Pressing the lever replays the same groups as armature movements and optional clicks, while highlighting dots and dashes on the strip. A small legend beside the strip maps each group to a place pictogram:

| Pictogram | Fictional courier code |
| --- | --- |
| Bridge | `· —` |
| Wharf | `— · ·` |
| Station | `— —` |

These are the courier's three place codes, not an exercise in spelling English with Morse. All three mappings are provided in the room. The message is **`· — / — · · / — —`**, visibly divided into groups from left to right. Use one-unit dots, three-unit dashes, one-unit gaps within a group and a clearly longer gap between groups. Offer unlimited replay and slower playback; the static strip is always sufficient with sound muted.

Below the legend are bridge, wharf and station buttons and three empty sequence positions. Choosing a pictogram appends it; undo and clear are available. Press the send lever to submit.

**Solution:** `[bridge, wharf, station]`. Correct acknowledgement opens the telegraph drawer and exposes `anchor-tile`. The shared journal stores the strip, legend and decoded order. Wrong submissions preserve the clue and allow immediate retry.

**Caption:** “Return the route.”

**Implementation boundary:** replay is local and must not move another player's controls. Submitted entries, solved state and the reward drawer are shared. Input uses discrete choices, not network timing or press duration. No microphone, hearing test or real-time tapping is required.

## P4 — The silent dispatch

**New puzzle type:** ordered multiple-item placement (`ordered-sockets`), combining the two investigation branches.

The dispatch box has three identical square recesses, a left-to-right arrow and the same three-place route motif as the telegraph strip. It accepts the moon, anchor and crown tiles. Each tile has a large engraved emblem and distinct edge notches as a second visual identifier. The map establishes which emblem belongs to each place; the telegraph establishes the place order.

**Deduction:** bridge → wharf → station, combined with the map, means **moon → anchor → crown**.

**Solution:** put `moon-tile`, `anchor-tile`, `crown-tile` in slots 0, 1 and 2 respectively, then press the latch. Opening requires P1, P2 and P3 to be solved as well as the correct arrangement. This prevents skipping the investigation by guessing the six tile permutations.

Before success, any inserted tile can be removed or moved. A placement transfers the physical item out of its holder's inventory into one shared slot; removal requires a free inventory slot. Wrong arrangements do not destroy or hide tiles, and give no per-slot correctness feedback. On success, tiles lock in place, the lid opens, the dispatch is automatically recorded as recovered, and `study-exit-key` becomes accessible.

**Caption:** “Follow the courier's route.” **Final action:** use the existing key-lock mechanic at `study-exit-door`.

**Implementation boundary:** ordered slots are a new mechanism, not three independent existing sockets. Validate item ownership, slot index, occupancy, allowed item IDs, range and container access. Commit item transfer and solve atomically, including concurrent submissions from two players. Return installed items through slot state after rejoin or restart; they must not also respawn as loose items.

## New objects and reference photos

The seven downloaded online references live in [the Sherlock reference folder](../ui/object-catalog/reference-photos/sherlock-holmes/README.md). That folder contains previews, attribution and links to source pages, plus `sources.json` with original/download URLs and checksums. No generated images are required for this plan.

| Proposed template / object | Build direction | Reference files in that folder |
| --- | --- | --- |
| `holmes-magnifier` | New handheld rim, lens and handle model; inventory tool that enlarges supported evidence | `02-magnifying-glass.jpg` |
| `boot-evidence-tray` | Shallow wood tray with a custom boot-impression illustration; fixed clue and comparison station | `03-bootprint-in-mud.jpg`, `07-investigation-table.jpg` |
| `sole-comparison-card` × 3 | Reuse paper geometry; add original sole illustrations and emblem tabs | `03-bootprint-in-mud.jpg`, `07-investigation-table.jpg` |
| `holmes-evidence-drawer` | Small desk drawer with a named interior anchor; reuse cabinet behavior with a new sliding visual | `07-investigation-table.jpg` |
| `london-route-board` | Wood-backed map, registration studs, paper surface and reward drawer | `04-london-map-1890.jpg`, `07-investigation-table.jpg` |
| `route-tracing-sheet` | Thin translucent paper with original holes and viewing windows; held, then installed | `04-london-map-1890.jpg` for paper/map proportions; window layout comes from P2 |
| `courier-telegraph` | New key, sounder coils, captive message strip and reward drawer; stylized composite apparatus | `05-telegraph-key-and-sounder.jpg` |
| `courier-code-card` / signal strip | Reuse note geometry with pictogram and pulse diagrams | `05-telegraph-key-and-sounder.jpg`, `07-investigation-table.jpg` |
| `courier-dispatch-box` | New low rectangular leather-covered box, top handle, hinged lid and original socket plate | `06-dispatch-box.jpg` |
| `moon-tile`, `anchor-tile`, `crown-tile` | Variations of existing brass puzzle tiles; add engraved symbols and notch patterns | Existing [tile reference sheet](../ui/object-catalog/reference-sheet.png); original symbols |
| Desk, shelves, cold fireplace | Simple procedural furniture; desk and shelves can start as catalog variations | `01-baker-street-study.jpg`, `07-investigation-table.jpg` |
| Opening note, recovered dispatch, key, door | Reuse existing note, key and door templates with room-specific appearance | Existing object catalog; `01-baker-street-study.jpg` for surroundings |

The footprint photograph is a modern material reference, not the final boot clue. The magnifier photograph supplies silhouette, not an exact material prescription. The telegraph photo depicts an American instrument; the game prop is a fictional Victorian-style composite. The dispatch-box sockets and tracing-sheet mechanism are original puzzle additions. These distinctions should remain in the asset notes.

## Engine features needed

All names below are proposals, not fields accepted by today's room loader. Introduce and document them before authoring the playable JSON.

| Feature | Required behavior | Main code areas |
| --- | --- | --- |
| Visual clue payloads | Text remains supported; add diagram/image clue data, short accessible labels, optional detail layers, and stable shared-journal entries | `src/shared/protocol.ts`, `src/server/rooms.ts`, `src/server/puzzles.ts`, `src/client/main.ts`, `src/client/text-texture-cache.ts` |
| Tool-based detail inspection | A selected magnifier opens a supported object's detailed view; discoveries persist for the team | Protocol, server action decoder/puzzles, client inspection and inventory |
| Four new mechanisms | Server-evaluated visual match, snapped overlay transform, symbol sequence and ordered physical slots | `src/shared/protocol.ts`, `src/server/client-message-decoder.ts`, `src/server/rooms.ts`, `src/server/puzzles.ts` |
| Prerequisite solves | Optional `requiresSolved` list; all listed puzzles must be solved before a final submission can succeed; validate references and cycles | Room parser and puzzle evaluator |
| Persistent interaction state | Add backward-compatible defaults for selections, overlay installation/pose, sequence entries and slot contents; persist discoveries and solved state | `src/server/puzzles.ts`, `src/server/sessions.ts`, `src/server/storage.ts`, shared state projection |
| New procedural models | Add magnifier, evidence tray/drawer, map station, telegraph and dispatch box builders, including collision and inspection poses | `src/shared/object-catalog.ts`, `src/server/object-catalog.ts`, `src/client/room-meshes.ts`, `src/client/room-scene.ts` |
| Puzzle interfaces | Focused visual panels with mouse and keyboard support, commit/undo/close controls and short contextual prompts | `src/client/main.ts`, `public/index.html`, `public/styles.css`; extract dedicated controllers as needed |
| Installed item lifecycle | Board-attached sheet and inserted tiles stay installed across disconnect/restart; ordinary held items retain the game's existing return behavior | Inventory actions, progress persistence, visibility and room-state projection |
| Room metadata | Optional display title/brief so the picker can present “The Silent Dispatch”; retain ID fallback for existing rooms | Room info/parser, server room list and client room picker |

Avoid a new global object type unless the implementation needs one: the magnifier can begin as a collectible `prop` with a tool capability; tiles remain `puzzle-piece`. New model names still need collision handling, because the current solid-object check enumerates model names. Keep answer keys and expected transforms in the server definition; client state contains only renderable clues and current interactions.

The loader currently permits one lock per object and one `reveals` target. This design keeps one puzzle per station; successful solves expose multiple rewards through containment rather than requiring a new multi-target reveal API. The dispatch and key share the box interior. Recording the dispatch on opening is an explicit new completion effect, not an assumption that ordinary clues are automatically read.

Current anchors resolve once when loading a room. New moving drawers and lids need their displayed contents attached to the animated container, or need to reveal contents only once the open animation finishes. Add named reward anchors with enough separation that two items never overlap. Use P2's installed-sheet state for its moving overlay rather than treating it as a static placement anchor.

## Small implementation work packages

Each unchecked package should be a separate reviewable change. Use placeholder geometry until the mechanics work. Check a package only when its acceptance criteria are met.

### 0. Design and references — completed here

- [x] Write the storyline, exact puzzle solutions, branch dependencies and reading limits.
- [x] Download online photos into the reference folder and record their sources and reuse terms.
- [x] Identify the engine additions separately from reusable existing features.

### 1. Visual clues and journal

Depends on: 0. Deliver diagram clue data, accessible labels, rendering and journal support; preserve existing text clues.

- [x] Add validated visual payloads and serve authored clue art from a game asset path such as `public/room-assets/sherlock-holmes/`.
- [x] Add an enlarged clue panel with zoom and pan; journal discoveries use the same renderer.
- [x] Verify a second player and a resumed session see the discovered visual clue, while undiscovered detail remains unavailable.

Done when a fixture room can show one illustrated clue, reveal a detail layer and retain both correctly through reconnect/restart.

### 2. Mechanism contracts and save state

Depends on: 1. Deliver validated mechanism definitions, action messages and progress shapes before wiring up room art.

- [x] Add the four mechanism discriminants, action bounds and backward-compatible state defaults.
- [x] Add `requiresSolved`, reference validation and cycle rejection.
- [x] Define transactional transfers between held, loose, installed and consumed item states; define shared update conflict handling, such as revision checks.
- [x] Keep expected answers out of browser projections and reject actions on hidden or out-of-range objects.

Done when old saved sessions and both current rooms still load, and invalid new definitions/actions fail with useful errors.

### 3. Magnifier and footprint comparison

Depends on: 1–2. Deliver the magnifier tool and P1 as one playable station with simple shapes.

- [x] Implement tool-based detail discovery and visual-choice submission.
- [x] Author the two wear marks and three comparison drawings from the P1 table.
- [x] Open the reward drawer exactly once; expose the moon tile and tracing sheet at separate anchors.

Done when a player can infer the moon match without reading prose; a teammate can inspect the journal; wrong choices, full inventory and competing pickups do not lose rewards.

### 4. Map overlay station

Depends on: 2–3. Deliver P2 with the exact grid fixture above.

- [x] Install/remove the sheet, move it by grid steps and rotate by quarter turns with mouse and keyboard controls.
- [x] Validate the three registration points and persist/broadcast the committed pose.
- [x] Open the crown-tile drawer and record the three place/emblem pairs when aligned.

Done when exactly one legal pose satisfies the holes, the puzzle works without precise dragging, and a reload preserves the sheet's installation and pose.

### 5. Telegraph station

Depends on: 1–2. Deliver P3, independently playable from the room's start.

- [x] Render the three-group strip and legend; implement repeatable and slower local playback.
- [x] Implement discrete pictogram sequence selection, undo, clear and send.
- [x] Open the anchor-tile drawer and preserve the decoded route in the journal.

Done when a player solves it with audio disabled, and overlapping playback/submissions by two players produce one persistent solve and one reward.

### 6. Dispatch box and final escape

Depends on: 2–5. Deliver P4 with temporary box geometry, then connect the existing key-lock exit.

- [x] Implement insertion/removal at three ordered slots, with item conservation and persistent occupancy.
- [x] Check `[moon-tile, anchor-tile, crown-tile]` plus the three prerequisite solves on latch submission.
- [x] Record the recovered dispatch on opening, expose the spare key and enable the study door.

Done when wrong arrangements remain editable, guessing before prerequisites cannot open the box, inserted tiles survive player disconnect/server restart, and key use completes the room for everyone.

### 7. Models and catalog entries

Depends on: 0 and the settled interaction dimensions from 3–6. Deliver lightweight procedural models guided by the downloaded photos.

- [x] Magnifier, evidence tray and sliding drawer.
- [x] Map station, registration studs and translucent tracing sheet.
- [x] Telegraph key, sounder, readable strip and reward drawer.
- [x] Dispatch box, hinged lid and three visible tile sockets.
- [x] Room furniture variations, emblem tiles and clearly separated placement anchors.
- [x] Add the objects and mechanisms to the catalog preview, with reference links and usage examples.

Done when models render in the catalog and room, collision matches solid furniture, held items fit the inventory view, and open containers display reachable rewards without clipping. Decorative glass can be simplified; it must not distort clue readability.

### 8. Assemble the room and finalize copy

Depends on: 3–7. Deliver `rooms/sherlock-holmes.json`, `catalog/sherlock-holmes.json`, original clue art and optional display metadata.

- [x] Place all stations, rewards, clues, spawns, scenery and exit using the documented coordinate/anchor conventions.
- [x] Wire the exact branch graph and answers; make all required clues available from the intended stage.
- [x] Use only the opening note, short captions, symbol labels and optional hints below; keep answer explanations in this design document.
- [x] Update room authoring documentation with each implemented mechanism and a small valid example.

Done when a new session can select the room and complete every step without developer controls or hidden information.

### 9. Playtest and regression pass

Depends on: 8.

- [x] Run `npm run check`, `npm test` and `npm run build`.
- [x] Add focused loader/evaluator/persistence tests for invalid definitions, intended and wrong solutions, prerequisite gating, hidden-object/range checks and concurrent item transfers.
- [x] Complete server-side solo and multiplayer solve coverage, including both branch orders and a player joining after clues are discovered.
- [x] Restart with partially placed overlay and socket state; confirm the journal, rewards and installed items remain correct.
- [x] Exercise full inventories, dropped tools, disconnected tile holders, duplicate insert/remove requests and an occupied-slot conflict; every unique item exists in exactly one place.
- [x] Confirm untimed/timed room paths and completion broadcast; replay current rooms to check their original mechanisms still work.
- [x] Complete an initial browser smoke review at 1280 × 720 with sound muted; the focused automated visual and room-asset suite covers clue rendering.

Done when a first-time player can discover the intended actions from the props and diagrams, explain the final deduction, and escape without a puzzle-breaking reset.

## Optional hint ladder and polish

Hints should be opt-in and use the existing clue/journal surface if possible. A general automated hint system is not required for the first release.

| Puzzle | Gentle hint | Direct hint |
| --- | --- | --- |
| P1 | “Study the heel and toe.” | “Match both signs of wear.” |
| P2 | “Three holes. Three pins.” | “Rotate, then slide the sheet.” |
| P3 | “Each group names a place.” | “Read the groups left to right.” |
| P4 | “The map names each tile.” | “Use the telegraphed place order.” |

After the room is fully playable, consider rain ambience, a ticking mantel clock, restrained sounder/latch sounds, a violin on a chair, a pipe on a stand and a soft paper movement animation. Additional clock puzzles, chemistry simulations, freeform evidence boards, NPC dialogue and random puzzle answers are outside this room's first implementation.

## Completion checklist for the room

- [x] Four distinct new puzzle interactions are playable, with the exact solutions documented above.
- [x] The two branches converge without requiring simultaneous players, off-screen knowledge or long notes.
- [x] Every reward remains recoverable; installed pieces and discoveries persist correctly.
- [x] The final dispatch deduction uses both the map and telegraph findings.
- [x] All required object references are local, with source attribution preserved; all final clue art is authored for this room.
- [x] A clean session can recover the dispatch and open the exit, and existing rooms still work.
