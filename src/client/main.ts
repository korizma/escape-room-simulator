import { INVENTORY_SLOT_COUNT } from "../shared/protocol.js";
import type { ClientMessage, ObjectView, PuzzleAction, RoomInfo, RoomStateView, ServerMessage } from "../shared/protocol.js";
import { keyForInteraction } from "./inventory.js";
import { clearCachedRecentSession, forgetSession, recentSessions, RECENT_SESSION_PREFIX, rememberSession } from "./recent-sessions.js";
import { RoomScene } from "./room-scene.js";
import { RecentSessionController } from "./recent-session-controller.js";
import { itemArt, titleFromId, visualViewer } from "./clue-viewer.js";
import { PuzzlePanel, puzzleStationTitle } from "./puzzle-panel.js";

type Handshake = Extract<ClientMessage, { type: "create" | "join" | "resume" }>;
type LobbyMode = "create" | "join";
type Page = "lobby" | "loading" | "ready" | "retry" | "play" | "complete";

function element<T extends HTMLElement>(id: string) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing interface element ${id}`);
  return node as T;
}

const viewport = element("viewport");
const inventoryHud = element("inventory-hud");
const lobbyScreen = element("lobby-screen");
const lobbyForm = element<HTMLFormElement>("lobby");
const lobbyError = element("lobby-error");
const playerName = element<HTMLInputElement>("name");
const createSessionFields = element("create-session-fields");
const roomSelect = element<HTMLSelectElement>("room");
const roomStatus = element("room-status");
const roomBrief = element("room-brief");
const timerField = element("timer-field");
const timed = element<HTMLInputElement>("timed");
const createButton = element<HTMLButtonElement>("create");
const joinSessionFields = element("join-session-fields");
const joinCode = element<HTMLInputElement>("join-code");
const joinCodeError = element("join-code-error");
const joinButton = element<HTMLButtonElement>("join");
const switchLobbyMode = element<HTMLButtonElement>("switch-lobby-mode");
const recentSection = element("recent-sessions");
const recentList = element("recent-list");
const deleteSessionDialog = element<HTMLDialogElement>("delete-session-dialog");
const deleteSessionRoom = element("delete-session-room");
const deleteSessionCode = element("delete-session-code");
const cancelDeleteSession = element<HTMLButtonElement>("cancel-delete-session");
const loadScreen = element("load-screen");
const loading = element("loading");
const readyRoom = element("ready-room");
const readyMessage = element("ready-message");
const enter = element<HTMLButtonElement>("enter");
const retryRoom = element("retry-room");
const retry = element<HTMLButtonElement>("retry");
const hud = element("hud");
const sessionButton = element<HTMLButtonElement>("session");
const inventory = element("inventory");
const inventorySelection = element("inventory-selection");
const prompt = element("prompt");
const feedback = element("feedback");
const controls = element("controls");
const puzzle = element<HTMLDialogElement>("puzzle");
const puzzleTitle = element("puzzle-title");
const puzzleContent = element("puzzle-content");
const puzzleError = element("puzzle-error");
const closePuzzleButton = element<HTMLButtonElement>("close-puzzle");
const puzzleFocus = element<HTMLElement>("puzzle-focus");
const puzzleFocusTitle = element("puzzle-focus-title");
const puzzleFocusInstructions = element("puzzle-focus-instructions");
const puzzleFocusError = element("puzzle-focus-error");
const puzzleFocusInstall = element<HTMLButtonElement>("puzzle-focus-install");
const puzzleFocusRotate = element<HTMLButtonElement>("puzzle-focus-rotate");
const puzzleFocusSubmit = element<HTMLButtonElement>("puzzle-focus-submit");
const puzzleFocusExit = element<HTMLButtonElement>("puzzle-focus-exit");
const journal = element<HTMLDialogElement>("clue-journal");
const journalTitle = element("journal-title");
const journalList = element("journal-list");
const journalEmpty = element("journal-empty");
const sessionMenu = element<HTMLDialogElement>("session-menu");
const shareCode = element<HTMLInputElement>("share-code");
const inviteLink = element<HTMLInputElement>("invite-link");
const rejoinLink = element<HTMLInputElement>("rejoin-link");
const copyStatus = element("copy-status");
const resumeRoom = element<HTMLButtonElement>("resume-room");
const completeScreen = element("complete-screen");
const resultTitle = element("result-title");
const clocks = ["ready-clock", "hud-clock", "puzzle-clock", "journal-clock"].map((id) => {
  const clock = element(id);
  const warning = document.createElement("span");
  warning.className = "countdown-warning";
  warning.textContent = "Time low";
  const time = document.createTextNode("");
  clock.append(warning, time);
  return { clock, time };
});
const copyFeedbackTimers = new WeakMap<HTMLButtonElement, number>();
const roomsById = new Map<string, RoomInfo>();
let recentSessionController: RecentSessionController;

let page: Page = "lobby";
let lobbyMode: LobbyMode = "create";
let socket: WebSocket | undefined;
let lastHandshake: Handshake | undefined;
let scene: RoomScene | undefined;
let state: RoomStateView | undefined;
let localPlayerId: string | undefined;
let pendingLock: string | undefined;
let stationPanel: PuzzlePanel | undefined;
let focusedPuzzleId: string | undefined;
let inspectedItemId: string | undefined;
let inspectingRoomObject = false;
let journalOpenedFromMenu = false;
let feedbackTimeout = 0;
let controlsTimeout = 0;
let selectedInventorySlot = 0;
let durationSeconds: number | undefined;
let completionMessage: string | undefined;
let countdownEnd: number | undefined;
let countdownTimeout = 0;

const inventorySlots = Array.from({ length: INVENTORY_SLOT_COUNT }, (_, index) => {
  const number = String(index + 1);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "inventory-slot";
  button.setAttribute("aria-keyshortcuts", number);
  button.addEventListener("click", () => selectInventorySlot(index));

  const digit = document.createElement("span");
  digit.className = "inventory-digit";
  digit.textContent = number;
  const keyIcon = makeItemIcon("key-icon");
  const noteIcon = makeItemIcon("inventory-note-icon");
  const itemIcon = makeItemIcon("inventory-item-icon");
  const art = makeItemIcon("inventory-art");
  button.append(digit, keyIcon, noteIcon, itemIcon, art);
  inventory.append(button);
  return { button, keyIcon, noteIcon, itemIcon, art, artSignature: "" };
});

function showPage(next: Page) {
  const wasLobby = page === "lobby";
  page = next;
  if (next === "lobby") recentSessionController?.activate();
  else if (wasLobby) recentSessionController?.deactivate();
  lobbyScreen.hidden = next !== "lobby";
  loadScreen.hidden = next !== "loading" && next !== "ready" && next !== "retry";
  loading.hidden = next !== "loading";
  readyRoom.hidden = next !== "ready";
  retryRoom.hidden = next !== "retry";
  hud.hidden = next !== "play";
  completeScreen.hidden = next !== "complete";
  if (next === "ready") enter.focus();
  if (next === "retry") retry.focus();
  if (next === "complete") resultTitle.focus();
}

function displayMessage(node: HTMLElement, message: string) {
  if (node.textContent !== message) node.textContent = message;
  node.hidden = !message;
}

function showJoinCodeError(message = "") {
  if (message) joinCode.setAttribute("aria-invalid", "true");
  else joinCode.removeAttribute("aria-invalid");
  displayMessage(joinCodeError, message);
}

function renderCountdown() {
  clearTimeout(countdownTimeout);
  const seconds = countdownEnd === undefined ? durationSeconds : Math.max(0, Math.ceil((countdownEnd - performance.now()) / 1000));
  const text = seconds === undefined ? "" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const urgent = seconds !== undefined && seconds <= 60;
  for (const { clock, time } of clocks) {
    if (time.data !== text) time.data = text;
    clock.hidden = !text;
    if (clock.hasAttribute("data-urgent") !== urgent) {
      clock.toggleAttribute("data-urgent", urgent);
      clock.setAttribute("aria-label", urgent ? "Time low" : "Time remaining");
    }
  }
  if (countdownEnd !== undefined && seconds) countdownTimeout = window.setTimeout(renderCountdown, 250);
}

function syncCountdown(next?: RoomStateView) {
  const finished = next?.complete || next?.expired;
  if (finished || !next) durationSeconds = undefined;
  countdownEnd = next?.remainingMs === undefined || finished ? undefined : performance.now() + next.remainingMs;
  displayMessage(readyMessage, durationSeconds === undefined ? "" : countdownEnd === undefined
    ? "The countdown starts when a player enters."
    : "The team’s countdown is running.");
  renderCountdown();
}

function notify(message: string) {
  clearTimeout(feedbackTimeout);
  displayMessage(feedback, message);
  feedbackTimeout = window.setTimeout(() => displayMessage(feedback, ""), 4200);
}

function isReadable(object: ObjectView | undefined) {
  return object?.type === "document" || object?.type === "surface-marking" || !!object?.visual || !!object?.hasDetail;
}

function heldItem(view = state) {
  return view?.heldItems[selectedInventorySlot];
}

function renderInventory() {
  const heldItems = state?.heldItems ?? [];
  for (const [index, slot] of inventorySlots.entries()) {
    const { button, keyIcon, noteIcon, itemIcon, art } = slot;
    const item = heldItems[index];
    const isKey = item?.type === "key";
    const isNote = isReadable(item);
    const artSignature = JSON.stringify([item?.visual, item?.tool, item?.appearance?.emblem]);
    if (slot.artSignature !== artSignature) {
      slot.artSignature = artSignature;
      const illustration = item && itemArt(item);
      art.replaceChildren(...(illustration ? [illustration] : []));
      art.hidden = !illustration;
    }
    const label = `Slot ${index + 1}, ${item ? item.label ?? titleFromId(item.id) : "empty"}`;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(index === selectedInventorySlot));
    button.title = label;
    keyIcon.hidden = !isKey || !art.hidden;
    noteIcon.hidden = !isNote || !art.hidden;
    itemIcon.hidden = !item || isKey || isNote || !art.hidden;
  }
  const selectedItem = heldItems[selectedInventorySlot];
  const inspectedItem = inspectingRoomObject
    ? state?.objects.find(({ id }) => id === inspectedItemId)
    : selectedItem?.id === inspectedItemId ? selectedItem : undefined;
  if (inspectedItemId && !inspectedItem && !state?.complete && !state?.expired) closePuzzle(false);
  displayMessage(inventorySelection, selectedItem ? `${titleFromId(selectedItem.id)} · Space Inspect · Q Drop` : "");
  scene?.setHeldItem(inspectedItem ?? selectedItem);
  updateFocusedPuzzle();
}

function selectInventorySlot(index: number) {
  if (selectedInventorySlot === index) return;
  selectedInventorySlot = index;
  renderInventory();
  updateStation();
}

function openSocket() {
  const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
  return new WebSocket(`${scheme}//${window.location.host}/ws`);
}

recentSessionController = new RecentSessionController({
  section: recentSection,
  list: recentList,
  dialog: deleteSessionDialog,
  room: deleteSessionRoom,
  code: deleteSessionCode,
  cancelButton: cancelDeleteSession,
  focusFallback: playerName,
  getSessions: recentSessions,
  forget: forgetSession,
  isActive: () => page === "lobby",
  resume: (token) => connect({ type: "resume", token }),
  reportError: (message) => displayMessage(lobbyError, message),
  clearError: () => displayMessage(lobbyError, ""),
  openSocket,
  titleFromId: (id) => roomsById.get(id)?.title ?? titleFromId(id),
});

function updateRoomOptions() {
  const room = roomsById.get(roomSelect.value);
  displayMessage(roomBrief, room?.brief ?? "");
  timerField.hidden = room?.durationSeconds === undefined;
}

async function loadRooms() {
  try {
    const response = await fetch("/api/rooms");
    if (!response.ok) throw new Error();
    const { rooms } = await response.json() as { rooms: RoomInfo[] };
    for (const room of rooms) roomsById.set(room.id, room);
    roomSelect.replaceChildren(...rooms.map((room) => new Option(room.title ?? titleFromId(room.id), room.id)));
    updateRoomOptions();
    createButton.disabled = rooms.length === 0;
    if (!rooms.length) displayMessage(roomStatus, "No room files are available.");
  } catch {
    displayMessage(roomStatus, "Couldn't load the rooms. Reload to try again.");
  }
}

function disconnect() {
  const current = socket;
  socket = undefined;
  current?.close();
}

function dismissDialogs() {
  journalOpenedFromMenu = false;
  resetPuzzle();
  if (puzzle.open) puzzle.close();
  if (journal.open) journal.close();
  if (sessionMenu.open) sessionMenu.close();
}

function returnToLobby(message = "", preserveLink = false) {
  disconnect();
  scene?.dispose();
  scene = undefined;
  state = undefined;
  syncCountdown();
  localPlayerId = undefined;
  lastHandshake = undefined;
  dismissDialogs();
  recentSessionController.clearHostCache();
  showPage("lobby");
  showJoinCodeError();
  displayMessage(lobbyError, message);
  if (!preserveLink) window.history.replaceState(null, "", window.location.pathname + window.location.search);
}

function connect(handshake: Handshake) {
  disconnect();
  scene?.disable();
  dismissDialogs();
  lastHandshake = handshake;
  showPage("loading");

  const connection = openSocket();
  socket = connection;
  let joined = false;
  const connectTimeout = window.setTimeout(() => {
    if (socket !== connection || joined) return;
    disconnect();
    showPage("retry");
  }, 8000);

  connection.addEventListener("open", () => {
    if (socket === connection) send(handshake);
  });
  connection.addEventListener("message", (event) => {
    if (socket !== connection || typeof event.data !== "string") return;
    let message: ServerMessage;
    try {
      message = JSON.parse(event.data) as ServerMessage;
    } catch {
      return;
    }
    if (message.type === "snapshot") {
      clearTimeout(connectTimeout);
      joined = true;
    } else if (message.type === "error" && !joined) {
      clearTimeout(connectTimeout);
      if (message.request === "resume" && handshake.type === "resume") forgetSession(handshake.token);
      const codeError = handshake.type === "join" && message.field === "joinCode";
      returnToLobby(codeError ? "" : message.message);
      if (codeError) showJoinCodeError(message.message);
      if (handshake.type === "join") joinCode.focus();
      return;
    }
    receive(message);
  });
  connection.addEventListener("close", (event) => {
    clearTimeout(connectTimeout);
    if (socket !== connection) return;
    socket = undefined;
    scene?.disable();
    dismissDialogs();
    if (joined && event.code !== 4001 && lastHandshake?.type === "resume") {
      connect(lastHandshake);
    } else {
      showPage("retry");
    }
  });
}

function send(message: ClientMessage) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function sendInteraction(message: ClientMessage) {
  if (!scene) return;
  if (!scene.isPuzzleFocused()) send({ type: "move", position: scene.position(), yaw: scene.facing() });
  send(message);
}

function dropHeldItem() {
  const item = state?.heldItems[selectedInventorySlot];
  if (page === "play" && item) sendInteraction({ type: "dropItem", objectId: item.id });
}

function receive(message: ServerMessage) {
  switch (message.type) {
    case "snapshot":
      applySnapshot(message);
      break;
    case "players":
      scene?.updatePlayers(message.players);
      break;
    case "state":
      applyState(message.state);
      break;
    case "sessionDeleted":
      recentSessionController.forgetDeleted(message.code);
      returnToLobby("The host deleted this session.");
      break;
    case "note":
      if (stationPanel?.objectId === message.objectId && message.visual) {
        stationPanel.showDetail(message.visual);
      } else if (page === "play" && !puzzle.open && !sessionMenu.open && !journal.open) {
        const slot = state?.heldItems.findIndex(({ id }) => id === message.objectId) ?? -1;
        if (slot >= 0) {
          selectInventorySlot(slot);
        } else {
          const object = state?.objects.find(({ id }) => id === message.objectId);
          if (object) inspectObject({ ...object, text: message.content, visual: message.visual ?? object.visual }, true);
        }
      }
      break;
    case "itemPickedUp": {
      if (page !== "play") break;
      const player = message.playerId === localPlayerId ? "You" : message.playerName;
      const item = message.objectType === "key" ? "a key" : `“${titleFromId(message.objectId)}”`;
      notify(`${player} picked up ${item}.`);
      break;
    }
    case "error":
      if (puzzle.open) displayMessage(puzzleError, message.message);
      else if (focusedPuzzleId) {
        scene?.resetFocusedPuzzlePreview();
        displayMessage(puzzleFocusError, message.message);
      }
      else if (page === "play") notify(message.message);
      break;
  }
}

function applySnapshot(message: Extract<ServerMessage, { type: "snapshot" }>) {
  focusedPuzzleId = undefined;
  puzzleFocus.hidden = true;
  document.body?.removeAttribute("data-puzzle-focus");
  lastHandshake = { type: "resume", token: message.rejoinToken };
  if (localPlayerId !== message.player.id) selectedInventorySlot = 0;
  localPlayerId = message.player.id;
  rememberSession(message.rejoinToken, message.room.id, message.code, message.player.name);
  const hash = new URLSearchParams({ rejoin: message.rejoinToken });
  window.history.replaceState(null, "", `#${hash.toString()}`);
  shareCode.value = message.code;
  const invite = new URL(window.location.pathname, window.location.origin);
  invite.hash = new URLSearchParams({ join: message.code }).toString();
  inviteLink.value = invite.href;
  rejoinLink.value = window.location.href;
  sessionButton.textContent = message.code;
  sessionButton.setAttribute("aria-label", `Session ${message.code}`);
  scene?.dispose();
  scene = undefined;
  durationSeconds = message.room.durationSeconds;
  completionMessage = message.room.completionMessage;

  try {
    scene = new RoomScene(viewport, inventoryHud, message.room, message.player, {
      move: (position, yaw) => send({ type: "move", position, yaw }),
      target: updatePrompt,
      interact,
      dropHeldItem,
      selectInventorySlot,
      inspectHeldItem,
      journal: openJournal,
      pause: openSessionMenu,
      exitPuzzleFocus: () => closeFocusedPuzzle(),
      installPuzzleSheet: (objectId, itemId) => {
        const index = state?.heldItems.findIndex(({ id }) => id === itemId) ?? -1;
        if (index < 0) return;
        if (selectedInventorySlot !== index) selectInventorySlot(index);
        sendInteraction({ type: "puzzleAction", objectId, action: { type: "install", itemId } });
      },
      puzzleAction: (objectId, action: PuzzleAction) => sendInteraction({ type: "puzzleAction", objectId, action }),
    });
    scene.updatePlayers(message.players);
    applyState(message.state);
  } catch (error) {
    console.error(error);
    returnToLobby("Couldn't start the 3D view. Enable WebGL and reload this link to rejoin.", true);
    return;
  }
  if (!message.state.complete && !message.state.expired) showPage("ready");
}

function applyState(next: RoomStateView) {
  const journalChanged = !state || state.clues.length !== next.clues.length || next.clues.some((clue, index) => {
    const previous = state!.clues[index];
    return previous.objectId !== clue.objectId || previous.content !== clue.content ||
      previous.visual?.src !== clue.visual?.src || previous.visual?.label !== clue.visual?.label;
  });
  state = next;
  syncCountdown(next);
  scene?.updateObjects(next.objects);
  if (journal.open && journalChanged) renderJournal();
  renderInventory();

  if (next.complete || next.expired) {
    closeFocusedPuzzle(false);
    scene?.disable();
    dismissDialogs();
    resultTitle.textContent = next.expired ? "Time’s up" : completionMessage ?? "Room escaped";
    if (next.expired) resultTitle.setAttribute("data-expired", "");
    else resultTitle.removeAttribute("data-expired");
    showPage("complete");
  } else if (pendingLock && next.objects.some((object) => object.id === pendingLock && object.open)) {
    closePuzzle();
  } else {
    updateFocusedPuzzle();
    updateStation();
  }
}

function enterRoom() {
  if (!scene || page !== "ready") return;
  if (durationSeconds !== undefined) send({ type: "start" });
  showPage("play");
  scene.enable(true);
  controls.hidden = false;
  clearTimeout(controlsTimeout);
  controlsTimeout = window.setTimeout(() => { controls.hidden = true; }, 5300);
}

function canCollect(object: ObjectView) {
  return object.canBePickedUp && (state?.heldItems.length ?? 0) < inventorySlots.length;
}

function updatePrompt(object: ObjectView | undefined) {
  let text = "";
  if (object?.puzzle && !object.open) text = `E · ${puzzleStationTitle(object.puzzle)}`;
  else if (object && canCollect(object)) text = object.type === "key" ? "E · Pick up key" : "E · Pick up";
  else if (isReadable(object)) text = "E · Read";
  else if (object?.canBePickedUp) text = "Inventory full";
  else if (object?.lock && !object.open) {
    if (!object.lock.available) text = "Lock unavailable";
    else if (object.lock.type === "code-lock") text = "E · Enter code";
    else if (object.lock.type === "item-socket") {
      const item = state?.heldItems[selectedInventorySlot];
      text = item ? `E · Insert ${titleFromId(item.id)}` : "Select a puzzle piece";
    } else if (object.lock.type === "key-lock") {
      const keyId = keyForInteraction(state?.heldItems ?? [], selectedInventorySlot);
      if (keyId) text = `E · Unlock with ${titleFromId(keyId)}`;
      else text = state?.heldItems.some(({ type }) => type === "key") ? "Select a key to hold" : "Key required";
    }
  }
  displayMessage(prompt, text);
}

function interact() {
  if (page !== "play" || puzzle.open || journal.open || sessionMenu.open) return;
  const target = scene?.lookingAt();
  if (!target) return;
  if (target.puzzle && !target.open) {
    openStation(target);
  } else if (canCollect(target)) {
    sendInteraction({ type: "pickUpItem", objectId: target.id });
  } else if (isReadable(target)) {
    const tool = heldItem();
    sendInteraction({ type: "inspect", objectId: target.id, ...(target.hasDetail && tool?.tool === "magnifier" ? { toolId: tool.id } : {}) });
  } else if (!target.canBePickedUp && target.lock?.available && !target.open) {
    if (target.lock.type === "code-lock") {
      openKeypad(target.id, target.lock.digits ?? 16);
    } else if (target.lock.type === "item-socket") {
      const item = state?.heldItems[selectedInventorySlot];
      if (item) sendInteraction({ type: "insertPiece", objectId: target.id, itemId: item.id });
    } else if (target.lock.type === "key-lock") {
      const keyId = keyForInteraction(state?.heldItems ?? [], selectedInventorySlot);
      if (keyId) sendInteraction({ type: "useKey", objectId: target.id, keyId });
    }
  }
}

function openPuzzle(view: "keypad" | "inspect" | "visual" | "station", title: string, content: HTMLElement) {
  scene?.disable();
  displayMessage(puzzleError, "");
  puzzle.dataset.view = view;
  puzzleTitle.textContent = title;
  puzzleContent.removeAttribute("tabindex");
  puzzleContent.replaceChildren(content);
  if (!puzzle.open) puzzle.showModal();
}

function closePuzzle(capture = true) {
  if (!puzzle.open) return;
  resetPuzzle();
  puzzle.close();
  if (page === "play") scene?.enable(capture);
}

function closeFocusedPuzzle(resume = true) {
  if (!focusedPuzzleId) return;
  focusedPuzzleId = undefined;
  puzzleFocus.hidden = true;
  document.body?.removeAttribute("data-puzzle-focus");
  displayMessage(puzzleFocusError, "");
  scene?.exitPuzzleFocus(resume);
  if (!resume) scene?.disable();
}

function updateFocusedPuzzle() {
  if (!focusedPuzzleId || !state) return;
  if (state.complete || state.expired) {
    closeFocusedPuzzle(false);
    return;
  }
  const object = state.objects.find(({ id }) => id === focusedPuzzleId);
  if (object?.puzzle?.type !== "overlay-align" || object.open) {
    closeFocusedPuzzle();
    return;
  }
  const view = object.puzzle;
  const hasSheet = state.heldItems.some(({ id }) => id === view.itemId);
  puzzleFocusTitle.textContent = puzzleStationTitle(view);
  puzzleFocusInstall.hidden = view.installed;
  puzzleFocusInstall.disabled = !hasSheet;
  puzzleFocusRotate.hidden = !view.installed;
  puzzleFocusRotate.disabled = !view.installed;
  puzzleFocusSubmit.hidden = !view.installed;
  puzzleFocusSubmit.disabled = !view.installed;
  puzzleFocusInstructions.textContent = view.installed
    ? "Drag the tracing sheet on the board. Use the clasp to check the alignment; arrow keys move the sheet and R rotates it."
    : hasSheet ? "Click the board or install the tracing sheet with I."
      : "Find and pick up the tracing sheet, then bring it to this board.";
}

function resetPuzzle() {
  pendingLock = undefined;
  stationPanel?.dispose();
  stationPanel = undefined;
  endInspection();
}

function updateStation() {
  if (!stationPanel || !state) return;
  const object = state.objects.find(({ id }) => id === stationPanel?.objectId);
  if (!object?.puzzle || object.open) closePuzzle();
  else stationPanel.update(state, object);
}

function openStation(object: ObjectView) {
  if (!object.puzzle || !state) return;
  if (object.puzzle.type === "overlay-align" && scene?.focusPuzzle(object.id)) {
    focusedPuzzleId = object.id;
    puzzleFocus.hidden = false;
    document.body?.setAttribute("data-puzzle-focus", "true");
    displayMessage(puzzleFocusError, "");
    updateFocusedPuzzle();
    return;
  }
  const inspect = (toolId: string) => {
    displayMessage(puzzleError, "");
    sendInteraction({ type: "inspect", objectId: object.id, toolId });
  };
  stationPanel = new PuzzlePanel({ ...object, puzzle: object.puzzle }, {
    send: (action) => {
      displayMessage(puzzleError, "");
      sendInteraction({ type: "puzzleAction", objectId: object.id, action });
    },
    inspect,
    selectedItem: heldItem,
    selectSlot: selectInventorySlot,
  });
  stationPanel.update(state, object);
  const previousClue = state.clues.find(({ objectId }) => objectId === object.id)?.visual;
  if (previousClue && previousClue.src !== object.visual?.src) stationPanel.showDetail(previousClue);
  openPuzzle("station", puzzleStationTitle(object.puzzle), stationPanel.element);
  const tool = heldItem();
  if (object.hasDetail && tool?.tool === "magnifier") inspect(tool.id);
}

function inspectHeldItem() {
  const item = state?.heldItems[selectedInventorySlot];
  if (item) inspectObject(item);
}

function inspectObject(item: ObjectView, fromRoom = false) {
  if (!scene || page !== "play" || puzzle.open || journal.open || sessionMenu.open) return;

  const content = document.createElement("div");
  if (item.visual) {
    content.className = "visual-inspection";
    content.append(visualViewer(item.visual).element);
    if (item.text && item.text !== item.visual.label) content.append(noteText(item.text));
    openPuzzle("visual", item.label ?? item.visual.label, content);
    return;
  }
  const preview = document.createElement("div");
  preview.className = "inspect-preview";
  content.append(preview);

  inspectedItemId = item.id;
  inspectingRoomObject = fromRoom;
  scene.setHeldItem(item);
  openPuzzle("inspect", item.label ?? titleFromId(item.id), content);
  puzzleContent.scrollTop = 0;
  scene.setInspection(preview);
}

function endInspection() {
  if (!inspectedItemId) return;
  inspectedItemId = undefined;
  inspectingRoomObject = false;
  scene?.setInspection();
  scene?.setHeldItem(state?.heldItems[selectedInventorySlot]);
}

function noteText(content: string) {
  const text = document.createElement("p");
  text.className = "note-text";
  text.textContent = content;
  return text;
}

function openKeypad(objectId: string, digits: number) {
  pendingLock = objectId;
  const form = document.createElement("form");
  form.className = "keypad";
  const label = document.createElement("label");
  label.textContent = "Lock code";
  const input = document.createElement("input");
  input.type = "text";
  input.inputMode = "numeric";
  input.autocomplete = "off";
  input.maxLength = digits;
  input.addEventListener("input", () => { input.value = input.value.replace(/\D/g, ""); });
  label.append(input);
  form.append(label);

  const grid = document.createElement("div");
  grid.className = "keypad-grid";
  const functionSymbols: Record<string, string | undefined> = { Clear: "↺", Delete: "⌫" };
  for (const key of ["1", "2", "3", "4", "5", "6", "7", "8", "9", "Clear", "0", "Delete"]) {
    const button = document.createElement("button");
    const symbol = functionSymbols[key];
    button.type = "button";
    button.className = symbol ? "secondary icon-button keypad-function" : "secondary";
    button.textContent = symbol ?? key;
    if (symbol) {
      button.setAttribute("aria-label", key);
      button.title = key;
    }
    button.addEventListener("click", () => {
      if (key === "Clear") input.value = "";
      else if (key === "Delete") input.value = input.value.slice(0, -1);
      else if (input.value.length < digits) input.value += key;
    });
    grid.append(button);
  }
  form.append(grid);
  const unlock = document.createElement("button");
  unlock.type = "submit";
  unlock.textContent = "Unlock";
  form.append(unlock);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!input.value) {
      displayMessage(puzzleError, "Enter a code.");
      input.focus();
      return;
    }
    displayMessage(puzzleError, "");
    sendInteraction({ type: "submitCode", objectId, code: input.value });
  });
  openPuzzle("keypad", "Code lock", form);
  input.focus();
}

function makeItemIcon(className: string) {
  const icon = document.createElement("span");
  icon.className = className;
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

function openSessionMenu() {
  if ((page !== "play" && page !== "complete") || puzzle.open || journal.open || sessionMenu.open) return;
  scene?.disable();
  resumeRoom.textContent = page === "complete" ? "Back to results" : "Resume";
  sessionMenu.showModal();
}

function closeSessionMenu() {
  if (!sessionMenu.open) return;
  sessionMenu.close();
  if (page === "play") scene?.enable(true);
}

function renderJournal() {
  const clues = state?.clues ?? [];
  journalEmpty.hidden = clues.length > 0;
  journalList.hidden = clues.length === 0;
  const rows = clues.map(({ objectId, content, visual }) => {
    const row = document.createElement("li");
    row.className = "note";
    const title = document.createElement("strong");
    title.textContent = visual?.label ?? titleFromId(objectId);
    row.append(title);
    if (visual) row.append(visualViewer(visual).element);
    if (content && content !== visual?.label) row.append(noteText(content));
    return row;
  });
  journalList.replaceChildren(...rows);
}

function openJournal() {
  if ((page !== "play" && page !== "complete") || puzzle.open || journal.open) return;
  journalOpenedFromMenu = sessionMenu.open;
  if (sessionMenu.open) sessionMenu.close();
  scene?.disable();
  renderJournal();
  journal.showModal();
  journalTitle.focus();
}

function closeJournal() {
  if (!journal.open) return;
  journal.close();
  if (journalOpenedFromMenu) openSessionMenu();
  else if (page === "play") scene?.enable(true);
  journalOpenedFromMenu = false;
}

async function copyValue(field: HTMLInputElement, button: HTMLButtonElement) {
  copyStatus.textContent = "";
  try {
    await navigator.clipboard.writeText(field.value);
    copyStatus.textContent = "Copied to clipboard.";
    button.setAttribute("data-copied", "");
    clearTimeout(copyFeedbackTimers.get(button));
    copyFeedbackTimers.set(button, window.setTimeout(() => {
      button.removeAttribute("data-copied");
      copyFeedbackTimers.delete(button);
    }, 1700));
  } catch {
    field.focus();
    field.select();
  }
}

function setLobbyMode(mode: LobbyMode) {
  lobbyMode = mode;
  const joining = mode === "join";
  createSessionFields.hidden = joining;
  roomSelect.disabled = joining;
  createButton.type = joining ? "button" : "submit";
  joinSessionFields.hidden = !joining;
  joinCode.disabled = !joining;
  joinButton.type = joining ? "submit" : "button";
  switchLobbyMode.textContent = joining ? "Create a new session" : "Join with a code";
  showJoinCodeError();
  displayMessage(lobbyError, "");
}

joinCode.addEventListener("input", () => showJoinCodeError());
joinCode.addEventListener("invalid", () => showJoinCodeError("Enter the join code."));
roomSelect.addEventListener("change", () => {
  timed.checked = true;
  updateRoomOptions();
});

switchLobbyMode.addEventListener("click", () => {
  setLobbyMode(lobbyMode === "create" ? "join" : "create");
  const nextField = lobbyMode === "join" ? joinCode : roomSelect;
  (playerName.value.trim() ? nextField : playerName).focus();
});

lobbyForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = playerName.value.trim();
  if (!name) {
    displayMessage(lobbyError, "Enter a display name.");
    playerName.focus();
    return;
  }
  if (lobbyMode === "join") {
    const code = joinCode.value.trim().toUpperCase();
    if (!code) {
      showJoinCodeError("Enter the join code.");
      joinCode.focus();
      return;
    }
    connect({ type: "join", code, name });
  } else if (roomSelect.value) {
    const timer = roomsById.get(roomSelect.value)?.durationSeconds;
    connect({ type: "create", roomId: roomSelect.value, name, ...(timer !== undefined ? { timed: timed.checked } : {}) });
  }
});

enter.addEventListener("click", enterRoom);
retry.addEventListener("click", () => { if (lastHandshake) connect(lastHandshake); });
closePuzzleButton.addEventListener("click", () => closePuzzle());
puzzle.addEventListener("cancel", (event) => { event.preventDefault(); closePuzzle(); });
puzzle.addEventListener("close", () => { if (!puzzle.open) resetPuzzle(); });
puzzle.addEventListener("keydown", (event) => {
  if (!inspectedItemId || event.code !== "Space") return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) closePuzzle();
});
puzzleFocusInstall.addEventListener("click", () => {
  displayMessage(puzzleFocusError, "");
  scene?.installFocusedSheet();
});
puzzleFocusRotate.addEventListener("click", () => {
  displayMessage(puzzleFocusError, "");
  scene?.moveFocusedSheet(0, 0, 1);
});
puzzleFocusSubmit.addEventListener("click", () => {
  displayMessage(puzzleFocusError, "");
  scene?.submitFocusedPuzzle();
});
puzzleFocusExit.addEventListener("click", () => closeFocusedPuzzle());
element("open-journal").addEventListener("click", openJournal);
element("session-journal").addEventListener("click", openJournal);
element("completed-journal").addEventListener("click", openJournal);
element("close-journal").addEventListener("click", closeJournal);
journal.addEventListener("cancel", (event) => { event.preventDefault(); closeJournal(); });
sessionButton.addEventListener("click", openSessionMenu);
resumeRoom.addEventListener("click", closeSessionMenu);
sessionMenu.addEventListener("cancel", (event) => { event.preventDefault(); closeSessionMenu(); });
for (const [id, field] of [["copy-code", shareCode], ["copy-invite", inviteLink], ["copy-link", rejoinLink]] as const) {
  const button = element<HTMLButtonElement>(id);
  button.addEventListener("click", () => { void copyValue(field, button); });
}
element("leave-room").addEventListener("click", () => returnToLobby());
element("save-completed-link").addEventListener("click", openSessionMenu);
element("leave-completed").addEventListener("click", () => returnToLobby());
loadScreen.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && page === "retry") returnToLobby();
});

function readEntryLink() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const token = params.get("rejoin");
  if (token) {
    if (lastHandshake?.type !== "resume" || lastHandshake.token !== token) connect({ type: "resume", token });
    return;
  }
  const code = params.get("join")?.trim().toUpperCase();
  if (!code || !/^[A-Z0-9]{6}$/.test(code)) return;
  if (page !== "lobby") returnToLobby("", true);
  setLobbyMode("join");
  joinCode.value = code;
  playerName.focus();
}

window.addEventListener("hashchange", readEntryLink);
window.addEventListener("storage", (event) => {
  if (event.key !== null && !event.key.startsWith(RECENT_SESSION_PREFIX)) return;
  if (event.newValue === null) clearCachedRecentSession(event.key);
  if (page === "lobby") recentSessionController.refresh();
});
recentSessionController.activate();
void loadRooms();
readEntryLink();
