# JSON Room Design

Build a room by placing reusable objects and connecting their clues and locks. The [object catalog](ui/object-catalog/index.html) shows the first collection and its visual references. The complete examples live in [`rooms/`](../rooms/).

```json
[
  {
    "id": "example-room",
    "size": { "width": 8, "depth": 6, "height": 3 },
    "spawns": [{ "position": [1, 0, 1] }],
    "objects": [
      {
        "id": "desk-note",
        "template": "loose-note",
        "location": { "position": [2, 0.01, 2], "rotation": [-90, 0, 0] },
        "logic": { "starting": true, "content": "Safe code: 0427" }
      },
      {
        "id": "office-safe",
        "template": "small-metal-safe",
        "location": { "position": [5, 0, 4], "rotation": [0, 180, 0] },
        "lock": {
          "template": "numeric-keypad",
          "code": "0427",
          "clues": ["desk-note"],
          "reveals": "open-exit"
        }
      },
      {
        "id": "exit-key",
        "template": "brass-key",
        "location": { "on": "office-safe", "anchor": "interior" }
      },
      {
        "id": "exit-door",
        "template": "wooden-door",
        "location": { "position": [8, 0, 3], "rotation": [0, -90, 0] },
        "lock": {
          "id": "open-exit",
          "template": "keyhole",
          "starting": false,
          "clues": ["exit-key"],
          "completesRoom": true
        }
      }
    ]
  }
]
```

The note supplies the safe code. Opening the safe exposes the key and activates the exit lock. Using that key on the door completes the room.

## Rooms and coordinates

Each JSON file contains an array of rooms. A room has a unique `id`, positive `size` dimensions in meters, at least one floor-level spawn, and an `objects` array. Optional `title`, `brief`, and `completionMessage` supply player-facing copy. Optional `durationSeconds` adds a whole-number time limit; the host can turn that timer off when creating a session. This choice is saved with the session.

Positions are `[x, y, z]` in meters from the southwest floor corner. X points east, Y up, and Z north. Rotation is in degrees, applied around fixed X, then Y, then Z axes; it defaults to zero. An unrotated object's front faces positive Z. Solid furniture and doors use a floor-level origin; notes, keys, and tiles use their center.

Object and puzzle IDs must be unique within a room. References stay within that room. An object's origin must lie within the room; place the rest of its geometry so it fits too.

## Built-in object templates

A `template` supplies the object's appearance, dimensions, collision, pickup default, and named placement anchors. Room instances supply their own IDs, positions, clue content, and puzzle connections.

| Template | Object type | Default use |
| --- | --- | --- |
| `loose-note` | `document` | Collectible paper clue |
| `wall-notice` | `document` | Fixed framed paper clue |
| `surface-marking` | `surface-marking` | Text directly on a surface |
| `brass-key` | `key` | Collectible key |
| `puzzle-tile` | `puzzle-piece` | Collectible piece for an item socket |
| `wooden-cabinet` | `prop` | Walnut container with brass fittings |
| `small-metal-safe` | `safe` | Dark metal safe |
| `wooden-door` | `door` | Paneled wooden door |
| `plain-prop` | `prop` | Simple solid block or stand |

Set `canBePickedUp` on an instance to override its template's default. Collected objects move to the holder's inventory and disappear from the room for everyone. An object can omit puzzle logic when it is only scenery.

## Clues

Documents and surface markings use their object ID as their clue ID. Their `logic` defines `content` and a `starting` availability flag. The shared journal records a clue the first time someone reads or collects it.

```json
{
  "id": "wall-instructions",
  "template": "wall-notice",
  "location": { "position": [3, 1.5, 0.025] },
  "logic": { "starting": true, "content": "Read the archive stamps in arrival order." }
}
```

A clue with `starting: false` becomes available when another puzzle names its ID in `reveals`. Physical containment also controls visibility, so an available clue placed inside a locked cabinet stays hidden until the cabinet opens.

## Lock presets

Attach a `lock` to a prop, safe, or door. The preset determines the mechanism and its default appearance. The same mechanisms work on each supported container or door.

| Lock template | Mechanism | Required instance fields |
| --- | --- | --- |
| `numeric-keypad` | `code-lock` | `code` digit string and at least one clue ID |
| `keyhole` | `key-lock` | Exactly one key ID in `clues` |
| `item-socket` | `item-socket` | Exactly one collectible puzzle-piece ID in `clues` |

`lock.id` defaults to `open-` followed by the object's ID, and `lock.starting` defaults to `true`. Set `reveals` to one clue ID or puzzle ID to activate it after success. Set `completesRoom: true` on the final puzzle. A key or puzzle piece can belong to only one lock or socket.

Keep codes as strings: `"0427"` preserves its leading zero. Clue references explain the answer; players can submit a code without first reading those clues. The server keeps answers out of the browser's room view.

## Named placement anchors

Use `location.on` and `location.anchor` to place an object relative to another object. References can point to objects defined later in the file. Unknown parents or anchors and cyclic placement references are rejected.

```json
{
  "id": "cabinet-note",
  "template": "loose-note",
  "location": { "on": "office-cabinet", "anchor": "top", "offset": [0.1, 0, 0] },
  "logic": { "starting": true, "content": "Check the transfer safe." }
}
```

Furniture offers `top` and containers offer `interior`. The anchor sets a suitable placement and orientation; optional `offset` and `rotation` customize placement in the anchor's local frame. Parent rotation is included, so moving or rotating a cabinet moves its contents with it when the room loads. Anchors resolve into ordinary world coordinates before a session starts; they do not create continuously moving attachments during play.

Built-in `top` and `interior` anchors use `surface: true`: the loader places the child's lower bound 1 mm above the anchor plane, accounting for its size and rotation. Paper, keys, and tiles therefore clear the supporting surface. An offset along the anchor's local Z axis lifts the object farther from that surface.

The `lockMount` anchor on cabinets, safes, and doors sets the attached lock device's position and optional rotation in the object's closed local coordinates. Override this anchor in a custom template to move its hardware; the device follows the opening door or panel.

Using `interior` also marks the child as contained. Its parent must have a lock; the child becomes accessible when that lock is solved. For absolute positions, `insideObjectId` can identify a container separately. Legacy keys can continue using `logic.insideObjectId`.

## Create an object variation

Add a JSON file under [`catalog/`](../catalog/). Each file can contain an `objects` array and a `locks` array. Extend an existing object template to reuse its model, behavior, and anchors while changing its visual defaults:

```json
{
  "objects": [
    {
      "id": "rust-red-safe",
      "extends": "small-metal-safe",
      "appearance": {
        "colors": { "body": "#703017", "panel": "#8C3C1C" }
      }
    }
  ]
}
```

Then use `"template": "rust-red-safe"` in any room. Restart the server after editing catalogs or rooms. Catalog files load from the `catalog/` directory beside the rooms directory, including when `ESCAPE_ROOM_ROOMS_DIR` points elsewhere.

Appearance supports `model`, full dimensions as `size: [width, height, depth]`, and `colors` slots named `body`, `panel`, and `detail`. Supported models are `prop`, `note`, `wall-notice`, `marking`, `key`, `tile`, `cabinet`, `safe`, and `door`. Keep the model compatible with the object's interaction type. Inherited anchor positions scale with a variation's dimensions. Override individual positions in `anchors` when an object needs a different layout.

A complete new template can supply its own `type`, `appearance`, `canBePickedUp`, and `anchors` instead of extending another template. An anchor is a named object with `position`, optional `rotation`, and optional `surface`. Instance `appearance` overrides can also change colors and dimensions for a single object, including its placement and lock anchors. Shared colors and dimensions keep simple variations data-driven. Adding a new model builder or a new interaction mechanic still requires code.

The server resolves templates and anchors before saving a session's room definition. Existing sessions retain their resolved appearance and puzzle data when catalogs are edited; newly created sessions use the updated catalog.

## Illustrated clues and investigation tools

Objects can carry `label`, `visual: { src, label }`, and `detail: { src, label }`. Visual sources must be local images at `/room-assets/<folder>/<filename>.svg` (also PNG, WebP, JPG or JPEG). Put the files under `public/room-assets/`; remote URLs, nested paths and traversal are rejected. The visual label is an accessible description. Images appear on the object's clue surface, in inspection, and in the shared journal. Ordinary text clues continue to work.

```json
{
  "id": "boot-evidence",
  "template": "holmes-evidence-drawer",
  "label": "Compare the wear.",
  "location": { "position": [2, 0, 2] },
  "visual": {
    "src": "/room-assets/sherlock-holmes/boot-evidence.svg",
    "label": "Muddy boot impression"
  },
  "detail": {
    "src": "/room-assets/sherlock-holmes/boot-evidence-detail.svg",
    "label": "Enlarged boot wear"
  }
}
```

A collectible `prop` with `tool: "magnifier"` can reveal an object's `detail` when held. Add that capability explicitly to the room instance using `holmes-magnifier`. The server checks tool ownership and interaction range. Discovering detail upgrades that object's existing journal entry for the whole team; its source is withheld from ordinary room snapshots until discovered through inspection. The journal retains the image after the tool is dropped or its holder leaves.

## Investigation mechanisms

The new mechanisms use an object's `logic` directly. The three existing `lock.template` presets remain available for their original mechanisms. A new station's common logic looks like this:

```json
{
  "id": "match-boot-evidence",
  "starting": true,
  "requiredClues": [],
  "mechanism": {
    "type": "visual-match",
    "choices": ["moon-card", "crown-card", "anchor-card"],
    "answer": "moon-card",
    "requiresDetail": "boot-evidence"
  },
  "records": ["moon-card"]
}
```

`requiresSolved` optionally lists puzzle IDs that must all be solved before submission succeeds. The loader rejects missing prerequisites and cycles. `records` lists clue object IDs to add to the shared journal on success, even if those clues are not separate visible objects. It does not expose an unavailable clue in the room; use `reveals` for that. Contained rewards become accessible when their parent station opens. A station still has one mechanism and one optional `reveals` target.

| Mechanism | Definition | Player actions |
| --- | --- | --- |
| `visual-match` | `choices`: at least two distinct visual clue object IDs; `answer`: one of those IDs; optional `requiresDetail`: object with detailed art | Inspect, choose a comparison card, submit |
| `overlay-align` | `itemId`, `grid: [columns,rows]`, `sheet: [columns,rows]`, `initial: {x,y,turn}`, `registrations: [{hole:[u,v],stud:[x,y]}]` | Install held sheet, slide, rotate, remove before solving, submit |
| `symbol-sequence` | `symbols: [{id,label,pulses,visual?}]`, `signal`: array of pulse strings, `answer`: ordered symbol IDs | Replay signal, append symbols, undo, clear, submit |
| `ordered-sockets` | `items`: distinct collectible puzzle-piece IDs; `answer`: ordered item IDs | Place held tile, remove tile, move installed tile to empty slot, submit |

Overlay coordinates start at the lower-left grid point. `turn` is 0–3 counterclockwise quarter turns around the sheet's local origin, followed by translation `(x,y)`. X and Y may be fractional for precise dragging; `sheet: [4,4]` therefore has corners `(0,0)` and `(3,3)`. The complete sheet must remain within the grid. Registration holes and studs are paired in array order, and each transformed hole must land within 0.08 grid units of its stud on both axes. The loader requires a legal solution. The Sherlock map's unique alignment is `{x:4,y:1,turn:1}`. Use at least two registration pairs and distinct shapes to make their correspondence clear.

Pulse strings contain `.` and `-`, with at most 12 pulses per group. Supply the room's decoding legend; no knowledge of Morse is assumed. Optional visual art on each symbol supplies a pictogram. Playback is local, while the entered sequence is shared. Submissions use discrete symbols rather than timing-sensitive input.

Installation transfers a physical item out of inventory. Installed sheets and socket contents stay installed through disconnects and server restarts. Removal checks the current item identity and requires a free inventory slot; direct moves between empty/filled sockets do not require inventory space. Solved stations cannot be edited. An item can belong to only one installation mechanism. Existing loose/held item recovery rules remain unchanged.

### Sherlock object collection

The built-in collection also includes `holmes-magnifier`, `boot-evidence-tray`, `holmes-evidence-drawer`, `london-route-board`, `route-tracing-sheet`, `courier-telegraph`, `courier-dispatch-box`, `holmes-writing-desk`, `holmes-bookshelf`, `holmes-fireplace`, and the `moon-tile`, `anchor-tile`, `crown-tile` variations. Tile appearance accepts `emblem: "moon" | "anchor" | "crown"`; other models do not accept an emblem.

Drawers, map boards and telegraphs offer a named `reward` anchor at the exposed reward shelf or open-tray position. Place a child with `location.on` / `anchor: "reward"` and **also** `insideObjectId` pointing to the station: only `interior` anchors imply containment automatically. The reward pose is static and chosen to be accessible after opening. Use separate offsets for multiple rewards.

See the playable [Sherlock room](../rooms/sherlock-holmes.json), its [design and work checklist](rooms/sherlock-holmes-plan.md), and the [online reference photos](ui/object-catalog/reference-photos/sherlock-holmes/README.md).

## Legacy room files

The original `type` and `logic` format remains supported. For example, an existing safe's lock can still be authored as:

```json
{
  "id": "office-safe",
  "type": "safe",
  "location": { "position": [5, 0, 4] },
  "logic": {
    "id": "open-office-safe",
    "starting": true,
    "requiredClues": ["desk-note"],
    "mechanism": { "type": "code-lock", "code": "0427" },
    "reveals": "open-exit"
  }
}
```

Use either the `lock` shorthand or legacy lock `logic` on an object. The server normalizes both into the same puzzle system.
