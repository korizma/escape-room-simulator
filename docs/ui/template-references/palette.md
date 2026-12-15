# Autumn archive palette

Cream and ivory carry the light menu surfaces. Walnut frames the interfaces that resemble physical objects. Burnt orange identifies the main action, and brick red signals errors and destructive actions.

| Role | Colour | Use |
| --- | --- | --- |
| Canvas | `#F6EFE3` | Lobby, loading, ready, and retry backgrounds |
| Paper | `#FFFAF0` | Panels, fields, and text on dark buttons |
| Toasted linen | `#E9D8C3` | Secondary buttons and inset surfaces |
| Espresso ink | `#2B1C16` | Main text, labels, and the dark edge around inventory numbers |
| Warm brown ink | `#65483B` | Secondary text and captions on light surfaces |
| Control border | `#8E6653` | Field edges and light panel outlines |
| Walnut | `#38251D` | Keypad and room-facing accents |
| Burnt orange | `#8C3C1C` | Primary buttons |
| Copper orange | `#A14B25` | Primary hover |
| Deep rust | `#703017` | Primary pressed and button base |
| Brick red | `#8C302A` | Errors, time warnings, and destructive controls |
| Pale clay | `#FAE9E1` | Error and urgent timer surfaces |
| Brass | `#C28C57` | Decorative clips and fittings |
| Dark amber | `#8B4219` | Focus ring on light controls |
| Pale amber | `#FFE3AB` | Room-facing focus ring and selected inventory edge |
| Room scrim | `#1B100BB8` | Dark overlay behind a popup |

## States and contrast

- Pair orange primary buttons with ivory text. The normal, hover, and pressed fills give contrast ratios of 7.27:1, 5.69:1, and 9.50:1 respectively. Use linen and dark ink for secondary actions.
- Pair brick red with text such as **Time low**, **Incorrect code**, or **Delete session** so the state is identifiable by its label.
- Keep each inventory box transparent. Pair a light edge with an espresso outline, and add a short bar at the bottom of the selected slot. Use dark outlines around the slot numbers and key icons.
- Check text and meaningful control edges against the actual rendered background, especially inventory over the 3D room. For flat surfaces, use [the WCAG text contrast reference](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) and [the control contrast reference](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html).

Use Georgia for headings, Trebuchet MS for controls and body copy, and Kalam for handwritten clues. Use tabular or monospaced digits for the timer and keypad.
