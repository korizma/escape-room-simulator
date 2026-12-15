import type { ObjectView, VisualClue } from "../shared/protocol.js";

export function titleFromId(id: string) {
  return id.replace(/[-_]+/g, " ").replace(/^./, (character) => character.toUpperCase());
}

export function clueImage(clue: VisualClue, className = "") {
  const image = document.createElement("img");
  image.src = clue.src;
  image.alt = clue.label;
  image.className = className;
  image.draggable = false;
  return image;
}

export function visualViewer(clue: VisualClue) {
  const viewer = document.createElement("div");
  viewer.className = "visual-viewer";
  const scroll = document.createElement("div");
  scroll.className = "visual-scroll";
  scroll.tabIndex = 0;
  scroll.setAttribute("aria-label", "Image preview. Use arrow keys to pan when zoomed in.");
  const canvas = document.createElement("div");
  canvas.className = "visual-canvas";
  const image = clueImage(clue);
  canvas.append(image);
  scroll.append(canvas);

  const zoom = document.createElement("button");
  zoom.type = "button";
  zoom.className = "secondary visual-zoom";
  zoom.textContent = "Zoom in";
  zoom.setAttribute("aria-pressed", "false");
  let enlarged = false;
  zoom.addEventListener("click", () => {
    enlarged = !enlarged;
    scroll.toggleAttribute("data-enlarged", enlarged);
    zoom.textContent = enlarged ? "Fit image" : "Zoom in";
    zoom.setAttribute("aria-pressed", String(enlarged));
    scroll.scrollLeft = enlarged ? (scroll.scrollWidth - scroll.clientWidth) / 2 : 0;
    scroll.scrollTop = enlarged ? (scroll.scrollHeight - scroll.clientHeight) / 2 : 0;
  });

  let drag: { id: number; x: number; y: number; left: number; top: number } | undefined;
  scroll.addEventListener("pointerdown", (event) => {
    if (!enlarged || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: scroll.scrollLeft, top: scroll.scrollTop };
    scroll.setPointerCapture(event.pointerId);
    scroll.focus({ preventScroll: true });
  });
  scroll.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    scroll.scrollLeft = drag.left + drag.x - event.clientX;
    scroll.scrollTop = drag.top + drag.y - event.clientY;
  });
  scroll.addEventListener("lostpointercapture", () => { drag = undefined; });
  viewer.append(scroll, zoom);

  return {
    element: viewer,
    setClue(next: VisualClue) {
      if (image.getAttribute("src") !== next.src) image.src = next.src;
      if (image.alt !== next.label) image.alt = next.label;
    },
  };
}

const glyphs: Record<string, string> = {
  moon: "M29 6a15 15 0 1 0 7 26A15 15 0 0 1 29 6Z",
  anchor: "M20 11v24m-7-19h14M7 25l-3 6 6-1m23-5 3 6-6-1M5 30q15 16 30 0M24 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  crown: "M8 28 5 12l9 5 6-10 6 10 9-5-3 16ZM9 33h22",
  bridge: "M4 32h32M5 22h30M10 22v10m20-10v10M5 21q15-25 30 0M12 13v9m8-14v14m8-9v9",
  wharf: "M7 23h26M10 23v8m20-8v8M14 22V9h13m-4 0v10m-3-3 3 3 3-3M4 34q4-5 8 0t8 0 8 0 8 0",
  station: "M5 33h30M8 31V16h24v15M5 16 20 6l15 10M16 31v-9h8v9",
  magnifier: "M28 17a11 11 0 1 1-22 0 11 11 0 0 1 22 0ZM25 25l11 11",
};

export function svgNode<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number> = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

export function pictogram(id: string) {
  if (!Object.hasOwn(glyphs, id)) return;
  const svg = svgNode("svg", { viewBox: "0 0 40 40", "aria-hidden": "true", class: "pictogram" });
  svg.append(svgNode("path", {
    d: glyphs[id], fill: "none", stroke: "currentColor", "stroke-width": 2.6, "stroke-linecap": "round", "stroke-linejoin": "round",
  }));
  return svg;
}

export function tileArt(id: string) {
  const glyph = pictogram(id.replace(/-tile$/, ""));
  if (!glyph) return;
  const tile = document.createElement("span");
  tile.className = "brass-tile";
  tile.dataset.emblem = id.replace(/-tile$/, "");
  tile.append(glyph);
  return tile;
}

export function itemArt(item: ObjectView) {
  if (item.visual) return clueImage(item.visual);
  if (item.tool === "magnifier") return pictogram("magnifier");
  const emblem = item.appearance?.emblem;
  if (emblem) return tileArt(emblem);
}
