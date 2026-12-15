import { INVENTORY_SLOT_COUNT } from "../shared/protocol.js";
import type { ClientMessage, ObjectView, RoomInfo, RoomStateView, ServerMessage } from "../shared/protocol.js";
import { clearCachedRecentSession, forgetSession, recentSessions, RECENT_SESSION_PREFIX, rememberSession } from "./recent-sessions.js";
import { RoomScene } from "./room-scene.js";

type Handshake = Extract<ClientMessage, { type: "create" | "join" | "resume" }>;
type RecentSessionRequest = Extract<ClientMessage, { type: "recentSessionHosts" | "deleteSession" }>;
type RecentSessionResponse = Extract<ServerMessage, { type: "recentSessionHosts" | "sessionDeleted" }>;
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
const recentHostStatus = new Map<string, boolean>();
const pendingHostLookups = new Set<string>();
const pendingSessionDeletions = new Set<string>();

let page: Page = "lobby";
let lobbyMode: LobbyMode = "create";
let socket: WebSocket | undefined;
let lastHandshake: Handshake | undefined;
let scene: RoomScene | undefined;
let state: RoomStateView | undefined;
let localPlayerId: string | undefined;
let pendingLock: string | undefined;
let inspectedItemId: string | undefined;
let inspectingRoomObject = false;
let journalOpenedFromMenu = false;
let feedbackTimeout = 0;
let controlsTimeout = 0;
let selectedInventorySlot = 0;
let durationSeconds: number | undefined;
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
  button.append(digit, keyIcon, noteIcon, itemIcon);
  inventory.append(button);
  return { button, keyIcon, noteIcon, itemIcon };
});

function showPage(next: Page) {
  if (next !== "lobby" && deleteSessionDialog.open) deleteSessionDialog.close("cancel");
  page = next;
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

function titleFromId(id: string) {
  return id.replace(/[-_]+/g, " ").replace(/^./, (character) => character.toUpperCase());
}

function isReadable(object: ObjectView | undefined) {
  return object?.type === "document" || object?.type === "surface-marking";
}

function renderInventory() {
  const heldItems = state?.heldItems ?? [];
  for (const [index, { button, keyIcon, noteIcon, itemIcon }] of inventorySlots.entries()) {
    const item = heldItems[index];
    const isKey = item?.type === "key";
    const isNote = isReadable(item);
    const label = `Slot ${index + 1}, ${item ? titleFromId(item.id) : "empty"}`;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(index === selectedInventorySlot));
    button.title = label;
    keyIcon.hidden = !isKey;
    noteIcon.hidden = !isNote;
    itemIcon.hidden = !item || isKey || isNote;
  }
  const selectedItem = heldItems[selectedInventorySlot];
  const inspectedItem = inspectingRoomObject
    ? state?.objects.find(({ id }) => id === inspectedItemId)
    : selectedItem?.id === inspectedItemId ? selectedItem : undefined;
  if (inspectedItemId && !inspectedItem && !state?.complete && !state?.expired) closePuzzle(false);
  displayMessage(inventorySelection, selectedItem ? `${titleFromId(selectedItem.id)} · Space Inspect · Q Drop` : "");
  scene?.setHeldItem(inspectedItem ?? selectedItem);
}

function selectInventorySlot(index: number) {
  if (selectedInventorySlot === index) return;
  selectedInventorySlot = index;
  renderInventory();
}

function heldKeyIds() {
  return state?.heldItems.filter(({ type }) => type === "key").map(({ id }) => id) ?? [];
}

function keyForInteraction(heldKeys: string[]) {
  if (heldKeys.length > inventorySlots.length) return undefined;
  const selectedItem = state?.heldItems[selectedInventorySlot];
  if (selectedItem?.type === "key") return selectedItem.id;
  return !selectedItem && heldKeys.length === 1 ? heldKeys[0] : undefined;
}

function renderRecentSessions() {
  const entries = recentSessions();
  const focused = document.activeElement instanceof HTMLButtonElement ? document.activeElement.dataset : undefined;
  let restoreFocus: HTMLButtonElement | undefined;
  const rows = entries.map(({ token, roomId, code, playerName }) => {
    const title = titleFromId(roomId);
    const row = document.createElement("li");
    row.className = "recent-entry";
    const details = document.createElement("div");
    const room = document.createElement("strong");
    room.textContent = title;
    const info = document.createElement("span");
    info.textContent = `${playerName} · ${code}`;
    details.append(room, info);
    const actions = document.createElement("div");
    actions.className = "recent-actions";
    const resume = document.createElement("button");
    resume.type = "button";
    resume.className = "secondary";
    resume.textContent = "Resume";
    resume.dataset.resumeToken = token;
    resume.setAttribute("aria-label", `Resume ${title} as ${playerName}, session ${code}`);
    resume.addEventListener("click", () => connect({ type: "resume", token }));
    if (token === focused?.resumeToken) restoreFocus = resume;
    actions.append(resume);
    if (recentHostStatus.get(token)) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "danger";
      remove.textContent = "Delete session";
      remove.disabled = pendingSessionDeletions.has(token);
      remove.dataset.deleteToken = token;
      remove.setAttribute("aria-label", `Delete session ${code} for ${title}`);
      remove.addEventListener("click", () => { void deleteRecentSession(token, title, code, remove); });
      if (token === focused?.deleteToken) restoreFocus = remove;
      actions.append(remove);
    }
    row.append(details, actions);
    return row;
  });
  recentList.replaceChildren(...rows);
  recentSection.hidden = rows.length === 0;
  restoreFocus?.focus();
  const unknown = entries.map(({ token }) => token).filter((token) => !recentHostStatus.has(token) && !pendingHostLookups.has(token));
  for (let index = 0; index < unknown.length; index += 100) void loadRecentHosts(unknown.slice(index, index + 100));
}

function openSocket() {
  const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
  return new WebSocket(`${scheme}//${window.location.host}/ws`);
}

async function requestRecentSession(request: RecentSessionRequest): Promise<RecentSessionResponse> {
  const connection = openSocket();
  let timeout = 0;
  try {
    return await new Promise((resolve, reject) => {
      const disconnected = () => reject(new Error("Couldn’t connect. Try again."));
      timeout = window.setTimeout(disconnected, 8000);
      connection.addEventListener("open", () => connection.send(JSON.stringify(request)));
      connection.addEventListener("close", disconnected);
      connection.addEventListener("message", (event) => {
        try {
          const message = JSON.parse(event.data as string) as ServerMessage;
          if (message.type === "error") reject(new Error(message.message));
          if (message.type === "recentSessionHosts" || message.type === "sessionDeleted") resolve(message);
        } catch {
          reject(new Error("Couldn’t read the server response. Try again."));
        }
      });
    });
  } finally {
    window.clearTimeout(timeout);
    connection.close();
  }
}

async function loadRecentHosts(tokens: string[]) {
  tokens.forEach((token) => pendingHostLookups.add(token));
  try {
    const message = await requestRecentSession({ type: "recentSessionHosts", tokens });
    if (message.type !== "recentSessionHosts") return;
    tokens.forEach((token, index) => {
      const isHost = message.hosts[index];
      if (isHost === null) forgetSession(token);
      else recentHostStatus.set(token, isHost);
    });
    if (page === "lobby") renderRecentSessions();
  } catch {
    // Resume remains available if the ownership lookup cannot connect.
  } finally {
    tokens.forEach((token) => pendingHostLookups.delete(token));
  }
}

function forgetDeletedSession(code: string) {
  for (const session of recentSessions()) {
    if (session.code === code) {
      forgetSession(session.token);
      recentHostStatus.delete(session.token);
    }
  }
}

function focusRecentSession(token: string) {
  if (page !== "lobby") return;
  const buttons = Array.from(recentList.querySelectorAll<HTMLButtonElement>("button"));
  const target = buttons.find((button) => button.dataset.deleteToken === token && !button.disabled)
    ?? buttons.find((button) => !button.disabled)
    ?? playerName;
  target.focus();
}

function confirmSessionDeletion(token: string, title: string, code: string): Promise<boolean> {
  if (deleteSessionDialog.open) return Promise.resolve(false);
  deleteSessionRoom.textContent = title;
  deleteSessionCode.textContent = code;
  deleteSessionDialog.returnValue = "cancel";
  return new Promise((resolve) => {
    deleteSessionDialog.addEventListener("close", () => {
      focusRecentSession(token);
      resolve(deleteSessionDialog.returnValue === "delete");
    }, { once: true });
    deleteSessionDialog.showModal();
    cancelDeleteSession.focus();
  });
}

async function deleteRecentSession(token: string, title: string, code: string, button: HTMLButtonElement) {
  if (pendingSessionDeletions.has(token)) return;
  if (!await confirmSessionDeletion(token, title, code) || page !== "lobby") return;
  pendingSessionDeletions.add(token);
  button.disabled = true;
  try {
    const message = await requestRecentSession({ type: "deleteSession", token });
    if (message.type !== "sessionDeleted") return;
    forgetDeletedSession(message.code);
    if (page === "lobby") {
      displayMessage(lobbyError, "");
    }
  } catch (error) {
    if (page === "lobby") displayMessage(lobbyError, (error as Error).message);
  } finally {
    pendingSessionDeletions.delete(token);
    button.disabled = false;
    if (page === "lobby") renderRecentSessions();
    focusRecentSession(token);
  }
}

async function loadRooms() {
  try {
    const response = await fetch("/api/rooms");
    if (!response.ok) throw new Error();
    const { rooms } = await response.json() as { rooms: RoomInfo[] };
    roomSelect.replaceChildren(...rooms.map((room) => new Option(titleFromId(room.id), room.id)));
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
  pendingLock = undefined;
  journalOpenedFromMenu = false;
  endInspection();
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
  showPage("lobby");
  showJoinCodeError();
  displayMessage(lobbyError, message);
  if (!preserveLink) window.history.replaceState(null, "", window.location.pathname + window.location.search);
  recentHostStatus.clear();
  renderRecentSessions();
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
  send({ type: "move", position: scene.position(), yaw: scene.facing() });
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
      forgetDeletedSession(message.code);
      returnToLobby("The host deleted this session.");
      break;
    case "note":
      if (page === "play" && !puzzle.open && !sessionMenu.open && !journal.open) {
        const slot = state?.heldItems.findIndex(({ id }) => id === message.objectId) ?? -1;
        if (slot >= 0) {
          selectInventorySlot(slot);
        } else {
          const object = state?.objects.find(({ id }) => id === message.objectId);
          if (object) inspectObject({ ...object, text: message.content }, true);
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
      else if (page === "play") notify(message.message);
      break;
  }
}

function applySnapshot(message: Extract<ServerMessage, { type: "snapshot" }>) {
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
  const journalChanged = state?.clues.length !== next.clues.length;
  state = next;
  syncCountdown(next);
  scene?.updateObjects(next.objects);
  if (journal.open && journalChanged) renderJournal();
  renderInventory();

  if (next.complete || next.expired) {
    scene?.disable();
    dismissDialogs();
    resultTitle.textContent = next.expired ? "Time’s up" : "Room escaped";
    if (next.expired) resultTitle.setAttribute("data-expired", "");
    else resultTitle.removeAttribute("data-expired");
    showPage("complete");
  } else if (pendingLock && next.objects.some((object) => object.id === pendingLock && object.open)) {
    closePuzzle(false);
    notify("Click the room to look around.");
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
  return object.canBePickedUp && (object.type === "key" || (state?.heldItems.length ?? 0) < inventorySlots.length);
}

function updatePrompt(object: ObjectView | undefined) {
  let text = "";
  if (object && canCollect(object)) text = object.type === "key" ? "E · Pick up key" : "E · Pick up";
  else if (isReadable(object)) text = "E · Read";
  else if (object?.canBePickedUp) text = "Inventory full";
  else if (object?.lock && !object.open) {
    if (!object.lock.available) text = "Lock unavailable";
    else if (object.lock.type === "code-lock") text = "E · Enter code";
    else if (object.lock.type === "item-socket") {
      const item = state?.heldItems[selectedInventorySlot];
      text = item ? `E · Insert ${titleFromId(item.id)}` : "Select a puzzle piece";
    } else {
      const heldKeys = heldKeyIds();
      const keyId = keyForInteraction(heldKeys);
      if (keyId) text = `E · Unlock with ${titleFromId(keyId)}`;
      else text = heldKeys.length ? "E · Choose key" : "Key required";
    }
  }
  displayMessage(prompt, text);
}

function interact() {
  if (page !== "play" || puzzle.open || journal.open || sessionMenu.open) return;
  const target = scene?.lookingAt();
  if (!target) return;
  if (canCollect(target)) {
    sendInteraction({ type: "pickUpItem", objectId: target.id });
  } else if (isReadable(target)) {
    sendInteraction({ type: "inspect", objectId: target.id });
  } else if (!target.canBePickedUp && target.lock?.available && !target.open) {
    if (target.lock.type === "code-lock") {
      openKeypad(target.id, target.lock.digits ?? 16);
    } else if (target.lock.type === "item-socket") {
      const item = state?.heldItems[selectedInventorySlot];
      if (item) sendInteraction({ type: "insertPiece", objectId: target.id, itemId: item.id });
    } else {
      const heldKeys = heldKeyIds();
      if (!heldKeys.length) return;
      const keyId = keyForInteraction(heldKeys);
      if (keyId) sendInteraction({ type: "useKey", objectId: target.id, keyId });
      else openKeyPicker(target.id, heldKeys);
    }
  }
}

function openPuzzle(view: "keypad" | "keys" | "inspect", title: string, content: HTMLElement) {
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
  pendingLock = undefined;
  endInspection();
  puzzle.close();
  if (page === "play") scene?.enable(capture);
}

function inspectHeldItem() {
  const item = state?.heldItems[selectedInventorySlot];
  if (item) inspectObject(item);
}

function inspectObject(item: ObjectView, fromRoom = false) {
  if (!scene || page !== "play" || puzzle.open || journal.open || sessionMenu.open) return;

  const content = document.createElement("div");
  const preview = document.createElement("div");
  preview.className = "inspect-preview";
  content.append(preview);

  inspectedItemId = item.id;
  inspectingRoomObject = fromRoom;
  scene.setHeldItem(item);
  openPuzzle("inspect", titleFromId(item.id), content);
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

function openKeyPicker(objectId: string, keys: string[]) {
  pendingLock = objectId;
  const actions = document.createElement("div");
  actions.className = "key-tray";
  for (const keyId of keys) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.append(makeItemIcon("key-icon"), document.createTextNode(titleFromId(keyId)));
    button.addEventListener("click", () => sendInteraction({ type: "useKey", objectId, keyId }));
    actions.append(button);
  }
  openPuzzle("keys", "Use a key", actions);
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
  const rows = clues.map(({ objectId, content }) => {
    const row = document.createElement("li");
    row.className = "note";
    const title = document.createElement("strong");
    title.textContent = titleFromId(objectId);
    row.append(title, noteText(content));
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
    connect({ type: "create", roomId: roomSelect.value, name });
  }
});

enter.addEventListener("click", enterRoom);
retry.addEventListener("click", () => { if (lastHandshake) connect(lastHandshake); });
closePuzzleButton.addEventListener("click", () => closePuzzle());
puzzle.addEventListener("cancel", (event) => { event.preventDefault(); closePuzzle(); });
puzzle.addEventListener("keydown", (event) => {
  if (!inspectedItemId || event.code !== "Space") return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) closePuzzle();
});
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
  if (page === "lobby") renderRecentSessions();
});
renderRecentSessions();
void loadRooms();
readEntryLink();
