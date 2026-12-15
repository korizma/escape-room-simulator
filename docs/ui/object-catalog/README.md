# First object catalog

With the game server running, open [localhost:3000/catalog/](http://localhost:3000/catalog/), or open [the catalog preview](index.html) directly in a browser to browse the reusable objects, the three lock mechanisms, and a room-authoring example. These are the visual defaults for room building; the game renders simple geometry with readable clues and consistent collision dimensions.

![The implemented procedural game models](models-preview.png)

The game model preview shows the original catalog objects. The Sherlock collection below is documented separately and is also built by the live Three.js object builders.

![Warm archive-style object reference sheet](reference-sheet.png)

The reference sheet was generated with the built-in image generation tool for this project. It follows the existing [autumn archive mood board](../template-references/mood-board/README.md): ivory paper, dark walnut, aged brass, espresso metal, and restrained rust accents. See [the exact generation prompt](generation-prompt.md). It is a visual reference; the game uses lightweight procedural models rather than the image as a texture.

| Object | Template ID | Simple model direction |
| --- | --- | --- |
| Loose note | `loose-note` | Ivory paper with readable clue text |
| Wall notice | `wall-notice` | Paper in a walnut frame |
| Surface marking | `surface-marking` | Clear lettering on the room surface |
| Brass key | `brass-key` | Round bow, stem, and teeth |
| Puzzle tile | `puzzle-tile` | Small brass geometric tile |
| Wooden cabinet | `wooden-cabinet` | Walnut body, inset opening panel, brass fittings |
| Metal safe | `small-metal-safe` | Espresso metal body and inset door |
| Wooden door | `wooden-door` | Walnut panels and brass handle |
| Plain prop | `plain-prop` | Simple walnut block or stand |

`numeric-keypad`, `keyhole`, and `item-socket` can be reused across cabinets, safes, and doors. Room-specific clue text, codes, keys, and puzzle connections stay in the room file.

## Sherlock Holmes collection

The second collection supplies models for the original Baker Street case [The Silent Dispatch](../../rooms/sherlock-holmes-plan.md). Its source photos are modeling references only; clue diagrams are authored by the room and displayed through visual clue payloads. See the [catalog gallery](index.html#sherlock-title) and [reference README](reference-photos/sherlock-holmes/README.md) for model notes and photo attribution.

| Object | Template ID | Dimensions (m) | Model notes |
| --- | --- | --- | --- |
| Magnifier | `holmes-magnifier` | 0.24 × 0.07 × 0.24 | Brass rim, translucent lens, wooden handle; non-solid pickup tool |
| Evidence tray | `boot-evidence-tray` | 0.90 × 0.08 × 0.55 | `evidence` anchor and clue-display face |
| Evidence drawer | `holmes-evidence-drawer` | 0.75 × 0.42 × 0.40 | Slides outward when opened; `reward` anchor |
| Route board | `london-route-board` | 1.55 × 1.15 × 0.16 | Registration studs, `map` and `reward` anchors, clue-display face |
| Tracing sheet | `route-tracing-sheet` | 0.72 × 0.72 × 0.006 | Thin paper with visible holes and clue-display face |
| Telegraph | `courier-telegraph` | 0.85 × 0.32 × 0.55 | Key, sounder, paper display; `strip` and `reward` anchors |
| Dispatch box | `courier-dispatch-box` | 0.75 × 0.38 × 0.58 | Hinged lid, interior and lock anchors, ordered three-slot plate |
| Symbol tiles | `moon-tile`, `anchor-tile`, `crown-tile` | 0.18 × 0.15 × 0.035 each | Brass tiles with distinct visible emblems |
| Writing desk | `holmes-writing-desk` | 2 × 0.82 × 0.9 | Walnut desk with drawers and a top anchor |
| Bookshelf | `holmes-bookshelf` | 1.2 × 2 × 0.38 | Shelves and visible book spines |
| Fireplace | `holmes-fireplace` | 1.5 × 1.7 × 0.45 | Cold stone surround |

Built-in definitions live in [`src/shared/object-catalog.ts`](../../../src/shared/object-catalog.ts). Add reusable variations in [`catalog/`](../../../catalog/); see [room-format.md](../../room-format.md) for examples and placement anchors.
