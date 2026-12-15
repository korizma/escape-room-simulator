# First object catalog

With the game server running, open [localhost:3000/catalog/](http://localhost:3000/catalog/), or open [the catalog preview](index.html) directly in a browser to browse the reusable objects, the three lock mechanisms, and a room-authoring example. These are the visual defaults for room building; the game renders simple geometry with readable clues and consistent collision dimensions.

![The implemented procedural game models](models-preview.png)

The game model preview was captured from the actual Three.js object builders in Firefox WebGL. A walnut backdrop behind the surface marking is used only to make the lettering visible in the preview.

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

Built-in definitions live in [`src/shared/object-catalog.ts`](../../../src/shared/object-catalog.ts). Add reusable variations in [`catalog/`](../../../catalog/); see [room-format.md](../../room-format.md) for examples and placement anchors.
