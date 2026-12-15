import { INVENTORY_SLOT_COUNT, transformOverlayPoint } from "../shared/protocol.js";
import type { GridPoint, ObjectView, OverlayPose, PuzzleAction, PuzzleChoice, PuzzleView, RoomStateView, VisualClue } from "../shared/protocol.js";
import { clueImage, itemArt, pictogram, svgNode, tileArt, titleFromId, visualViewer } from "./clue-viewer.js";

const stationTitles: Record<PuzzleView["type"], string> = {
  "visual-match": "Boot evidence",
  "overlay-align": "London route board",
  "symbol-sequence": "Courier telegraph",
  "ordered-sockets": "Dispatch box",
};

export function puzzleStationTitle(puzzle: PuzzleView) {
  return stationTitles[puzzle.type];
}

interface PanelControls {
  send(action: PuzzleAction): void;
  inspect(toolId: string): void;
  selectedItem(state: RoomStateView): ObjectView | undefined;
  selectSlot(index: number): void;
}

interface MechanismPanel {
  element: HTMLElement;
  update(mechanism: PuzzleView, state: RoomStateView): void;
  dispose?(): void;
  showDetail?(clue: VisualClue): void;
}

function div(className: string) {
  const element = document.createElement("div");
  element.className = className;
  return element;
}

function button(label: string, onClick: () => void, secondary = true) {
  const element = document.createElement("button");
  element.className = secondary ? "secondary" : "";
  element.type = "button";
  element.textContent = label;
  element.addEventListener("click", () => {
    if (element.getAttribute("aria-disabled") !== "true") onClick();
  });
  return element;
}

function setDisabled(element: HTMLButtonElement, disabled: boolean) {
  element.setAttribute("aria-disabled", String(disabled));
}

function setStatus(element: HTMLElement, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

function text(className: string, content: string) {
  const element = document.createElement("p");
  element.className = className;
  element.textContent = content;
  return element;
}

function itemPicker(controls: PanelControls, eligible: (item: ObjectView) => boolean) {
  const element = div("station-items");
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", "Held items");
  let visibleItems = "";
  let buttons: { index: number; button: HTMLButtonElement }[] = [];
  function update(state: RoomStateView) {
    const items = state.heldItems.flatMap((item, index) => eligible(item) ? [{ item, index }] : []);
    const signature = JSON.stringify(items.map(({ item, index }) => [item.id, index]));
    if (visibleItems !== signature) {
      visibleItems = signature;
      buttons = items.map(({ item, index }) => {
        const label = item.label ?? titleFromId(item.id);
        const option = button(label, () => controls.selectSlot(index));
        const art = itemArt(item);
        if (art) option.prepend(art);
        option.setAttribute("aria-keyshortcuts", String(index + 1));
        return { index, button: option };
      });
      element.replaceChildren(...buttons.map(({ button }) => button));
      element.hidden = buttons.length === 0;
    }
    const selected = controls.selectedItem(state);
    for (const { index, button } of buttons) button.setAttribute("aria-pressed", String(state.heldItems[index]?.id === selected?.id));
  }
  return { element, update };
}

type VisualMatch = Extract<PuzzleView, { type: "visual-match" }>;

function visualMatchPanel(view: VisualMatch, object: ObjectView, controls: PanelControls): MechanismPanel {
  const element = div("match-layout");
  const evidence = div("match-evidence");
  const viewer = object.visual && visualViewer(object.visual);
  const picker = itemPicker(controls, (item) => item.tool === "magnifier");
  let heldTool: ObjectView | undefined;
  let magnified = false;
  const inspect = button("Use magnifier", () => {
    if (heldTool) controls.inspect(heldTool.id);
  });
  const lens = pictogram("magnifier");
  if (lens) inspect.prepend(lens);
  const hint = text("station-note", "");
  hint.setAttribute("role", "status");
  if (viewer) evidence.append(viewer.element);
  evidence.append(picker.element, inspect, hint);

  const comparisons = div("match-comparisons");
  const heading = document.createElement("h3");
  heading.className = "station-subheading";
  heading.textContent = "Comparison cards";
  const cards = div("match-cards");
  const compare = button("Seal comparison", () => controls.send({ type: "submit" }), false);
  comparisons.append(heading, cards, compare);
  element.append(evidence, comparisons);
  let signature = "";
  let choices: { id: string; button: HTMLButtonElement }[] = [];
  return {
    element,
    showDetail(clue) {
      magnified = true;
      viewer?.setClue(clue);
      hint.hidden = true;
    },
    update(next, state) {
      if (next.type !== view.type) return;
      picker.update(state);
      heldTool = controls.selectedItem(state);
      if (heldTool?.tool !== "magnifier") heldTool = undefined;
      setDisabled(inspect, !heldTool);
      const carried = state.heldItems.some(({ tool }) => tool === "magnifier");
      setStatus(hint, carried ? "Select the magnifier." : "Pick up the magnifier.");
      hint.hidden = !!heldTool || magnified;
      const changed = JSON.stringify(next.choices);
      if (changed !== signature) {
        signature = changed;
        choices = next.choices.map((choice) => {
          const card = button(choice.label, () => controls.send({ type: "select", choiceId: choice.id }));
          card.classList.add("comparison-card");
          if (choice.visual) {
            card.replaceChildren(clueImage(choice.visual));
            card.setAttribute("aria-label", choice.label);
          }
          return { id: choice.id, button: card };
        });
        cards.replaceChildren(...choices.map(({ button }) => button));
      }
      for (const choice of choices) choice.button.setAttribute("aria-pressed", String(next.selected === choice.id));
      setDisabled(compare, !next.selected);
    },
  };
}

type OverlayAlign = Extract<PuzzleView, { type: "overlay-align" }>;

const registrationMarks = [
  "M-.2 0a.2 .2 0 1 0 .4 0a.2 .2 0 1 0-.4 0Z",
  "M-.22-.26v.52l.49-.26Z",
  "M-.19-.19h.38v.38h-.38Z",
];

export function registrationMarkPath(index: number, [x, y]: GridPoint) {
  return registrationMarks[index % registrationMarks.length]!.replace(/^M/, `M${x} ${y}m`);
}

function overlayMap(view: OverlayAlign, visual?: VisualClue) {
  const element = svgNode("svg", { viewBox: "0 0 900 700", class: "route-map", role: "img", "aria-label": visual?.label ?? "Route alignment board" });
  const xStart = 90;
  const yStart = 580;
  const xStep = 720 / (view.grid[0] - 1 || 1);
  const yStep = 450 / (view.grid[1] - 1 || 1);
  if (visual) element.append(svgNode("image", { href: visual.src, width: 900, height: 700 }));
  else element.append(svgNode("rect", { width: 900, height: 700, rx: 20, class: "route-map-paper" }));
  const grid = svgNode("g", { transform: `translate(${xStart} ${yStart}) scale(${xStep} ${-yStep})` });
  const alternatives = registrationMarks;
  if (!visual) {
    for (let column = 0; column < view.grid[0]; column++) {
      grid.append(svgNode("path", { d: `M${column} 0v${view.grid[1] - 1}`, class: "route-map-line" }));
    }
    for (let row = 0; row < view.grid[1]; row++) {
      grid.append(svgNode("path", { d: `M0 ${row}h${view.grid[0] - 1}`, class: "route-map-line" }));
    }
    for (const [index, { stud }] of view.registrations.entries()) {
      grid.append(svgNode("path", {
        class: "route-map-stud",
        d: alternatives[index % alternatives.length],
        transform: `translate(${stud[0]} ${stud[1]})`,
      }));
    }
  }
  const overlay = svgNode("g", { class: "route-sheet" });
  const [width, height] = view.sheet;
  const edge = `M-.48-.48H${width - .52}V${height - .52}H-.48Z`;
  const holes = view.registrations.map(({ hole }, i) => registrationMarkPath(i, hole));
  const isLondon = visual?.src.endsWith("/sherlock-holmes/london-route-map.svg");
  // Three framed viewports are part of the authored London tracing sheet.
  const windows = isLondon ? [[1, 1], [3, 1], [1, 2]].map(([x, y]) => `M${x - .4} ${y - .42}h.8v.84h-.8Z`) : [];
  const sheetGrid = [
    ...Array.from({ length: width - 1 }, (_, index) => `M${index + .5}-.43v${height - .14}`),
    ...Array.from({ length: height - 1 }, (_, index) => `M-.43${index + .5}h${width - .14}`),
  ];
  const caption = svgNode("text", {
    x: width - .68,
    y: -3.22,
    class: "route-sheet-caption",
    transform: "scale(1 -1)",
    "text-anchor": "end",
  });
  caption.textContent = "TRACE · NORTH";
  overlay.append(
    svgNode("path", { d: [edge, ...holes, ...windows].join(" "), class: "route-vellum", "fill-rule": "evenodd" }),
    svgNode("path", { d: sheetGrid.join(" "), class: "route-sheet-grid", fill: "none" }),
    svgNode("path", { d: holes.join(" "), class: "route-holes", fill: "none" }),
    svgNode("path", { d: windows.join(" "), class: "route-windows", fill: "none" }),
    svgNode("path", { d: edge, class: "route-sheet-hit-area", fill: "transparent" }),
    caption,
  );
  grid.append(overlay);
  element.append(grid);
  return { element, overlay, xStep, yStep };
}

export function fitOverlayPose(view: OverlayAlign, pose: OverlayPose): OverlayPose {
  const turnValue = Number.isFinite(pose.turn) ? pose.turn : view.pose.turn;
  const turn = ((Math.trunc(turnValue) % 4) + 4) % 4;
  const [width, height] = view.sheet;
  const rotated = ([[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]] satisfies GridPoint[])
    .map((point) => transformOverlayPoint(point, { x: 0, y: 0, turn }));
  const xs = rotated.map(([x]) => x);
  const ys = rotated.map(([, y]) => y);
  const minX = -Math.min(...xs);
  const minY = -Math.min(...ys);
  const maxX = view.grid[0] - 1 - Math.max(...xs);
  const maxY = view.grid[1] - 1 - Math.max(...ys);
  if (minX > maxX || minY > maxY) return view.pose;
  const x = Number.isFinite(pose.x) ? pose.x : view.pose.x;
  const y = Number.isFinite(pose.y) ? pose.y : view.pose.y;
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
    turn,
  };
}

function overlayPanel(view: OverlayAlign, object: ObjectView, controls: PanelControls): MechanismPanel {
  const element = div("align-layout");
  const map = overlayMap(view, object.visual);
  const board = div("align-board");
  board.append(map.element);
  const actions = div("align-actions");
  const picker = itemPicker(controls, (item) => item.id === view.itemId);
  let current = view;
  let held: ObjectView | undefined;
  let drag: { id: number; x: number; y: number; xStepPixels: number; yStepPixels: number; start: OverlayPose; end: OverlayPose } | undefined;
  const applyPose = (pose: OverlayPose) => {
    map.overlay.setAttribute("transform", `translate(${pose.x} ${pose.y}) rotate(${pose.turn * 90})`);
  };
  const sendPose = (pose: OverlayPose) => {
    if (current.installed && (pose.x !== current.pose.x || pose.y !== current.pose.y || pose.turn !== current.pose.turn)) {
      controls.send({ type: "transform", pose });
    }
  };
  const step = (x: number, y: number, turn = 0) => {
    const pose = current.pose;
    sendPose(fitOverlayPose(current, { x: pose.x + x, y: pose.y + y, turn: pose.turn + turn }));
  };

  const attach = button("Install sheet", () => {
    if (current.installed) controls.send({ type: "remove", itemId: current.itemId });
    else if (held?.id === current.itemId) controls.send({ type: "install", itemId: held.id });
  });
  const hint = text("station-note", "");
  hint.setAttribute("role", "status");
  const dpad = div("align-dpad");
  dpad.setAttribute("role", "group");
  dpad.setAttribute("aria-label", "Slide the tracing sheet");
  const directions = [
    { label: "Move up", arrow: "↑", key: "ArrowUp", x: 0, y: 1, position: "up" },
    { label: "Move left", arrow: "←", key: "ArrowLeft", x: -1, y: 0, position: "left" },
    { label: "Move down", arrow: "↓", key: "ArrowDown", x: 0, y: -1, position: "down" },
    { label: "Move right", arrow: "→", key: "ArrowRight", x: 1, y: 0, position: "right" },
  ];
  const arrows = directions.map(({ label, arrow, key, x, y, position }) => {
    const arrowButton = button(arrow, () => step(x, y));
    arrowButton.setAttribute("aria-label", label);
    arrowButton.setAttribute("aria-keyshortcuts", key);
    arrowButton.dataset.direction = position;
    dpad.append(arrowButton);
    return arrowButton;
  });
  const turn = button("↺ Rotate sheet", () => step(0, 0, 1));
  turn.setAttribute("aria-keyshortcuts", "R");
  const clasp = button("Fasten clasp", () => controls.send({ type: "submit" }), false);
  actions.append(picker.element, attach, hint, dpad, turn, clasp);
  element.append(board, actions);
  element.addEventListener("keydown", (event) => {
    if (!current.installed || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.code === "KeyR" || directions.some(({ key }) => key === event.key)) {
      event.preventDefault();
      const direction = directions.find(({ key }) => key === event.key);
      if (direction) step(direction.x, direction.y);
      else if (!event.repeat) step(0, 0, 1);
    }
  });

  map.overlay.addEventListener("pointerdown", (event) => {
    if (!current.installed || event.button !== 0) return;
    event.preventDefault();
    const bounds = map.element.getBoundingClientRect();
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      xStepPixels: map.xStep * bounds.width / 900,
      yStepPixels: map.yStep * bounds.height / 700,
      start: current.pose,
      end: current.pose,
    };
    map.element.setPointerCapture(event.pointerId);
    map.overlay.classList.add("dragging");
  });
  map.element.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    drag.end = fitOverlayPose(current, {
      x: drag.start.x + (event.clientX - drag.x) / drag.xStepPixels,
      y: drag.start.y - (event.clientY - drag.y) / drag.yStepPixels,
      turn: drag.start.turn,
    });
    applyPose(drag.end);
  });
  map.element.addEventListener("pointerup", (event) => {
    if (drag?.id !== event.pointerId) return;
    const pose = drag.end;
    drag = undefined;
    map.overlay.classList.remove("dragging");
    sendPose(pose);
  });
  const cancelDrag = () => {
    if (!drag) return;
    drag = undefined;
    map.overlay.classList.remove("dragging");
    applyPose(current.pose);
  };
  map.element.addEventListener("pointercancel", (event) => {
    if (drag?.id === event.pointerId) cancelDrag();
  });
  map.element.addEventListener("lostpointercapture", cancelDrag);

  return {
    element,
    update(next, state) {
      if (next.type !== view.type) return;
      if (!next.installed || next.pose.x !== current.pose.x || next.pose.y !== current.pose.y || next.pose.turn !== current.pose.turn) {
        if (drag && map.element.hasPointerCapture(drag.id)) map.element.releasePointerCapture(drag.id);
        drag = undefined;
      }
      current = next;
      held = controls.selectedItem(state);
      picker.update(state);
      picker.element.hidden ||= next.installed;
      attach.textContent = next.installed ? "Remove sheet" : "Install sheet";
      const hasSheet = state.heldItems.some(({ id }) => id === next.itemId);
      setStatus(hint, next.installed ? "Drag or use arrow keys." : hasSheet ? "Select the tracing sheet." : "Find the tracing sheet.");
      hint.hidden = !next.installed && held?.id === next.itemId;
      setDisabled(attach, next.installed ? state.heldItems.length >= INVENTORY_SLOT_COUNT : held?.id !== next.itemId);
      for (const arrow of arrows) setDisabled(arrow, !next.installed);
      setDisabled(turn, !next.installed);
      setDisabled(clasp, !next.installed);
      map.overlay.style.display = next.installed ? "" : "none";
      if (!drag) applyPose(next.pose);
    },
  };
}

type SymbolSequence = Extract<PuzzleView, { type: "symbol-sequence" }>;

function pulses(group: string) {
  const line = div("pulse-group");
  line.setAttribute("role", "img");
  line.setAttribute("aria-label", Array.from(group, (character) => character === "." ? "dot" : "dash").join(", "));
  const marks = Array.from(group, (character) => {
    const mark = document.createElement("span");
    mark.className = character === "." ? "pulse-dot" : "pulse-dash";
    mark.setAttribute("aria-hidden", "true");
    line.append(mark);
    return mark;
  });
  return { line, marks };
}

export function telegraphFrames(signal: string[]) {
  return signal.flatMap((group, groupIndex) => Array.from(group).flatMap((mark, pulseIndex) => [
    { groupIndex, pulseIndex, units: mark === "." ? 1 : 3 },
    { groupIndex, pulseIndex: -1, units: pulseIndex === group.length - 1 ? 4 : 1 },
  ]));
}

function symbolArt(symbol: PuzzleChoice) {
  if (symbol.visual) return clueImage(symbol.visual);
  return pictogram(symbol.id);
}

function sequencePanel(view: SymbolSequence, controls: PanelControls): MechanismPanel {
  const element = div("telegraph-layout");
  const tape = div("telegraph-tape");
  tape.setAttribute("aria-label", "Intercepted signal");
  const groups = view.signal.map(pulses);
  tape.append(...groups.map(({ line }) => line));
  const playback = div("telegraph-playback");
  const sounder = div("signal-sounder");
  sounder.setAttribute("aria-hidden", "true");
  sounder.append(document.createElement("span"));

  const options = div("playback-options");
  let slow = false;
  let sound = false;
  let audio: AudioContext | undefined;
  let timeout: number | undefined;
  let active: HTMLElement | undefined;
  const frames = telegraphFrames(view.signal);
  const slowButton = button("Slow playback", () => {
    slow = !slow;
    slowButton.setAttribute("aria-pressed", String(slow));
  });
  slowButton.setAttribute("aria-pressed", "false");
  const soundButton = button("Sound", () => {
    sound = !sound;
    soundButton.setAttribute("aria-pressed", String(sound));
  });
  soundButton.setAttribute("aria-pressed", "false");
  soundButton.hidden = typeof AudioContext === "undefined";

  function stop() {
    window.clearTimeout(timeout);
    active?.removeAttribute("data-active");
    active = undefined;
    sounder.removeAttribute("data-active");
    replay.textContent = "Replay signal";
  }

  function clickSound() {
    if (!audio || audio.state !== "running") return;
    const oscillator = audio.createOscillator();
    const envelope = audio.createGain();
    const now = audio.currentTime;
    oscillator.type = "triangle";
    oscillator.frequency.value = 580;
    envelope.gain.setValueAtTime(.1, now);
    envelope.gain.exponentialRampToValueAtTime(.001, now + .06);
    oscillator.connect(envelope).connect(audio.destination);
    oscillator.start();
    oscillator.stop(now + .06);
  }

  function play(index: number) {
    active?.removeAttribute("data-active");
    const frame = frames[index];
    if (!frame) {
      stop();
      return;
    }
    const { groupIndex, pulseIndex, units } = frame;
    active = groups[groupIndex].marks[pulseIndex];
    active?.setAttribute("data-active", "");
    sounder.toggleAttribute("data-active", !!active);
    if (sound && active) clickSound();
    timeout = window.setTimeout(() => play(index + 1), units * (slow ? 310 : 170));
  }

  const replay = button("Replay signal", () => {
    stop();
    if (sound && typeof AudioContext !== "undefined") {
      audio ??= new AudioContext();
      void audio.resume().catch(() => {});
    }
    replay.textContent = "Replay from start";
    play(0);
  });
  options.append(replay, slowButton, soundButton);
  playback.append(sounder, options);

  const legend = div("telegraph-symbols");
  legend.setAttribute("role", "group");
  legend.setAttribute("aria-label", "Courier code legend and entry buttons");
  const symbols = view.symbols.map((symbol) => {
    const entry = button(symbol.label, () => controls.send({ type: "append", symbolId: symbol.id }));
    const art = symbolArt(symbol);
    if (art) entry.prepend(art);
    entry.append(pulses(symbol.pulses).line);
    return entry;
  });
  legend.append(...symbols);
  const input = div("telegraph-entry");
  input.setAttribute("role", "group");
  input.setAttribute("aria-label", "Decoded order");
  const cells = Array.from({ length: view.length }, (_, index) => {
    const cell = div("telegraph-cell");
    cell.setAttribute("role", "img");
    cell.setAttribute("aria-label", `Entry ${index + 1}, empty`);
    input.append(cell);
    return cell;
  });
  const actions = div("station-actions");
  const undo = button("Undo", () => controls.send({ type: "undo" }));
  const clear = button("Clear", () => controls.send({ type: "clear" }));
  const submit = button("Send route", () => controls.send({ type: "submit" }), false);
  actions.append(undo, clear, submit);
  element.append(tape, playback, legend, input, actions);
  let renderedEntries = "";
  return {
    element,
    dispose() {
      stop();
      if (audio) void audio.close().catch(() => {});
    },
    update(next) {
      if (next.type !== view.type) return;
      const signature = JSON.stringify(next.entries);
      if (signature !== renderedEntries) {
        renderedEntries = signature;
        for (const [index, cell] of cells.entries()) {
          const symbol = next.symbols.find(({ id }) => id === next.entries[index]);
          const art = symbol && symbolArt(symbol);
          cell.replaceChildren();
          if (art) cell.append(art);
          else if (symbol) cell.textContent = symbol.label;
          cell.setAttribute("aria-label", `Entry ${index + 1}, ${symbol?.label ?? "empty"}`);
          cell.toggleAttribute("data-filled", !!symbol);
        }
      }
      for (const symbol of symbols) setDisabled(symbol, next.entries.length >= next.length);
      setDisabled(undo, next.entries.length === 0);
      setDisabled(clear, next.entries.length === 0);
      setDisabled(submit, next.entries.length !== next.length);
    },
  };
}

type OrderedSockets = Extract<PuzzleView, { type: "ordered-sockets" }>;

function socketsPanel(view: OrderedSockets, controls: PanelControls): MechanismPanel {
  const element = div("sockets-layout");
  const box = div("dispatch-box-panel");
  const arrow = div("dispatch-order");
  arrow.setAttribute("aria-hidden", "true");
  const sockets = div("dispatch-sockets");
  sockets.setAttribute("role", "group");
  sockets.setAttribute("aria-label", "Dispatch sockets from left to right");
  box.append(arrow, sockets);
  let current = view;
  let selected: { slot: number; id: string } | undefined;
  let held: ObjectView | undefined;
  let inventoryFull = false;
  const accepted = (item: ObjectView) => current.items.some(({ id }) => id === item.id);
  const picker = itemPicker({
    ...controls,
    selectSlot(index) {
      selected = undefined;
      controls.selectSlot(index);
    },
  }, accepted);

  const buttons = view.slots.map((_, index) => button("", () => {
    const occupant = current.slots[index];
    if (occupant) {
      selected = selected?.slot === index ? undefined : { slot: index, id: occupant };
      refreshControls();
    } else if (selected) {
      controls.send({ type: "move", fromSlot: selected.slot, slot: index, itemId: selected.id });
    } else if (held) {
      controls.send({ type: "place", slot: index, itemId: held.id });
    }
  }));
  sockets.append(...buttons);
  const hint = text("station-note", "");
  hint.setAttribute("role", "status");
  const actions = div("station-actions");
  const take = button("Take tile", () => {
    if (selected) controls.send({ type: "remove", slot: selected.slot, itemId: selected.id });
  });
  const submit = button("Lift latch", () => controls.send({ type: "submit" }), false);
  actions.append(take, submit);
  element.append(box, picker.element, hint, actions);

  function refreshControls() {
    for (const [index, button] of buttons.entries()) {
      const id = current.slots[index];
      const choice = current.items.find((item) => item.id === id);
      if (button.dataset.item !== (id ?? "")) {
        button.dataset.item = id ?? "";
        const art = choice && (choice.visual ? clueImage(choice.visual) : tileArt(choice.id));
        button.replaceChildren();
        if (art) button.append(art);
        else button.textContent = choice ? titleFromId(choice.label) : "";
        button.toggleAttribute("data-filled", !!choice);
      }
      button.setAttribute("aria-pressed", String(selected?.slot === index));
      button.setAttribute("aria-label", `Socket ${index + 1}, ${choice ? titleFromId(choice.label) : "empty"}`);
      setDisabled(button, !id && !selected && !held);
    }
    setDisabled(take, !selected || inventoryFull);
    setDisabled(submit, current.slots.includes(null));
    setStatus(hint, selected ? inventoryFull ? "Inventory full. Move tile here." : "Move or take the tile."
      : held ? "Choose an empty socket." : current.slots.includes(null) ? "Select a held tile." : "");
    hint.hidden = !hint.textContent;
  }

  return {
    element,
    update(next, state) {
      if (next.type !== view.type) return;
      if (selected && next.slots[selected.slot] !== selected.id) selected = undefined;
      const item = controls.selectedItem(state);
      if (held?.id !== item?.id && item && accepted(item)) selected = undefined;
      current = next;
      held = item && accepted(item) ? item : undefined;
      inventoryFull = state.heldItems.length >= INVENTORY_SLOT_COUNT;
      picker.update(state);
      refreshControls();
    },
  };
}

export class PuzzlePanel {
  readonly objectId: string;
  readonly element = div("station-panel");
  private readonly mechanism: MechanismPanel;

  constructor(object: ObjectView & { puzzle: PuzzleView }, private readonly controls: PanelControls) {
    this.objectId = object.id;
    const view = object.puzzle;
    this.element.dataset.mechanism = view.type;
    if (object.label) this.element.append(text("station-caption", object.label));
    switch (view.type) {
      case "visual-match": this.mechanism = visualMatchPanel(view, object, controls); break;
      case "overlay-align": this.mechanism = overlayPanel(view, object, controls); break;
      case "symbol-sequence": this.mechanism = sequencePanel(view, controls); break;
      case "ordered-sockets": this.mechanism = socketsPanel(view, controls); break;
    }
    this.element.append(this.mechanism.element);
    this.element.addEventListener("keydown", (event) => {
      if (!/^Digit[1-9]$/.test(event.code) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      if (!event.repeat) controls.selectSlot(Number(event.code.slice(-1)) - 1);
    });
  }

  update(state: RoomStateView, object: ObjectView) {
    if (object.puzzle) this.mechanism.update(object.puzzle, state);
  }

  showDetail(clue: VisualClue) {
    this.mechanism.showDetail?.(clue);
  }

  dispose() {
    this.mechanism.dispose?.();
  }
}
