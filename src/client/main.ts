import type { ClientMessage, ObjectView, RoomInfo, RoomStateView, ServerMessage } from "../shared/protocol.js";
import { RoomScene } from "./room-scene.js";

type Handshake = Extract<ClientMessage, { type: "create" | "join" | "resume" }>;
type Page = "lobby" | "loading" | "ready" | "retry" | "play" | "complete";

function element<T extends HTMLElement>(id: string) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing interface element ${id}`);
  return node as T;
}

const viewport = element("viewport");
const lobbyScreen = element("lobby-screen");
const lobbyForm = element<HTMLFormElement>("lobby");
const lobbyError = element("lobby-error");
const playerName = element<HTMLInputElement>("name");
const roomSelect = element<HTMLSelectElement>("room");
const createButton = element<HTMLButtonElement>("create");
const joinCode = element<HTMLInputElement>("join-code");
const joinButton = element<HTMLButtonElement>("join");
const loadScreen = element("load-screen");
const loading = element("loading");
const enter = element<HTMLButtonElement>("enter");
const retry = element<HTMLButtonElement>("retry");
const hud = element("hud");
const sessionButton = element<HTMLButtonElement>("session");
const inventory = element("inventory");
const prompt = element("prompt");
const feedback = element("feedback");
const controls = element("controls");
const puzzle = element<HTMLDialogElement>("puzzle");
const puzzleTitle = element("puzzle-title");
const puzzleContent = element("puzzle-content");
const puzzleError = element("puzzle-error");
const sessionMenu = element<HTMLDialogElement>("session-menu");
const shareCode = element<HTMLInputElement>("share-code");
const rejoinLink = element<HTMLInputElement>("rejoin-link");
const resumeRoom = element<HTMLButtonElement>("resume-room");
const completeScreen = element("complete-screen");

let page: Page = "lobby";
let socket: WebSocket | undefined;
let lastHandshake: Handshake | undefined;
let scene: RoomScene | undefined;
let state: RoomStateView | undefined;
let pendingLock: string | undefined;
let feedbackTimeout = 0;
let controlsTimeout = 0;

function showPage(next: Page) {
  page = next;
  lobbyScreen.hidden = next !== "lobby";
  loadScreen.hidden = next !== "loading" && next !== "ready" && next !== "retry";
  loading.hidden = next !== "loading";
  enter.hidden = next !== "ready";
  retry.hidden = next !== "retry";
  hud.hidden = next !== "play";
  completeScreen.hidden = next !== "complete";
  if (next === "ready") enter.focus();
  if (next === "retry") retry.focus();
}

function displayMessage(node: HTMLElement, message: string) {
  if (node.textContent !== message) node.textContent = message;
  node.hidden = !message;
}

function notify(message: string) {
  clearTimeout(feedbackTimeout);
  displayMessage(feedback, message);
  feedbackTimeout = window.setTimeout(() => displayMessage(feedback, ""), 4200);
}

function titleFromId(id: string) {
  return id.replace(/[-_]+/g, " ").replace(/^./, (character) => character.toUpperCase());
}

async function loadRooms() {
  try {
    const response = await fetch("/api/rooms");
    if (!response.ok) throw new Error();
    const { rooms } = await response.json() as { rooms: RoomInfo[] };
    roomSelect.replaceChildren(...rooms.map((room) => new Option(titleFromId(room.id), room.id)));
    createButton.disabled = rooms.length === 0;
    if (!rooms.length) displayMessage(lobbyError, "No room files are available.");
  } catch {
    if (page === "lobby") displayMessage(lobbyError, "Couldn't load the rooms. Reload to try again.");
  }
}

function disconnect() {
  const current = socket;
  socket = undefined;
  current?.close();
}

function dismissDialogs() {
  pendingLock = undefined;
  if (puzzle.open) puzzle.close();
  if (sessionMenu.open) sessionMenu.close();
}

function returnToLobby(message = "", preserveLink = false) {
  disconnect();
  scene?.dispose();
  scene = undefined;
  state = undefined;
  lastHandshake = undefined;
  dismissDialogs();
  displayMessage(lobbyError, message);
  if (!preserveLink) window.history.replaceState(null, "", window.location.pathname + window.location.search);
  showPage("lobby");
}

function connect(handshake: Handshake) {
  disconnect();
  scene?.disable();
  dismissDialogs();
  lastHandshake = handshake;
  showPage("loading");

  const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
  const connection = new WebSocket(`${scheme}//${window.location.host}/ws`);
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
      returnToLobby(message.message);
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
    case "note":
      if (page === "play" && !sessionMenu.open) openNote(message.content);
      break;
    case "error":
      if (puzzle.open) displayMessage(puzzleError, message.message);
      else if (page === "play") notify(message.message);
      break;
  }
}

function applySnapshot(message: Extract<ServerMessage, { type: "snapshot" }>) {
  lastHandshake = { type: "resume", token: message.rejoinToken };
  const hash = new URLSearchParams({ rejoin: message.rejoinToken });
  window.history.replaceState(null, "", `#${hash.toString()}`);
  shareCode.value = message.code;
  rejoinLink.value = window.location.href;
  sessionButton.textContent = `Session ${message.code}`;
  scene?.dispose();
  scene = undefined;

  try {
    scene = new RoomScene(viewport, message.room, message.player, {
      move: (position, yaw) => send({ type: "move", position, yaw }),
      target: updatePrompt,
      interact,
      pause: openSessionMenu,
    });
    scene.updatePlayers(message.players);
    applyState(message.state);
  } catch (error) {
    console.error(error);
    returnToLobby("Couldn't start the 3D view. Enable WebGL and reload this link to rejoin.", true);
    return;
  }
  if (!message.state.complete) showPage("ready");
}

function applyState(next: RoomStateView) {
  state = next;
  scene?.updateObjects(next.objects);
  const count = next.heldKeys.length;
  displayMessage(inventory, count ? `${count} ${count === 1 ? "key" : "keys"}` : "");

  if (next.complete) {
    scene?.disable();
    dismissDialogs();
    showPage("complete");
  } else if (pendingLock && next.objects.some((object) => object.id === pendingLock && object.open)) {
    closePuzzle(false);
    notify("Click the room to look around.");
  }
}

function enterRoom() {
  if (!scene || page !== "ready") return;
  showPage("play");
  scene.enable(true);
  controls.hidden = false;
  clearTimeout(controlsTimeout);
  controlsTimeout = window.setTimeout(() => { controls.hidden = true; }, 5300);
}

function updatePrompt(object: ObjectView | undefined) {
  let text = "";
  if (object?.type === "document" || object?.type === "surface-marking") text = "E · Read";
  else if (object?.type === "key") text = "E · Pick up key";
  else if (object?.lock && !object.open) {
    if (!object.lock.available) text = "Lock unavailable";
    else if (object.lock.type === "code-lock") text = "E · Enter code";
    else text = state?.heldKeys.length ? "E · Use key" : "Key required";
  }
  displayMessage(prompt, text);
}

function interact() {
  if (page !== "play" || puzzle.open || sessionMenu.open) return;
  const target = scene?.lookingAt();
  if (!target) return;
  if (target.type === "document" || target.type === "surface-marking") {
    sendInteraction({ type: "inspect", objectId: target.id });
  } else if (target.type === "key") {
    sendInteraction({ type: "pickUpKey", objectId: target.id });
  } else if (target.lock?.available && !target.open) {
    if (target.lock.type === "code-lock") openKeypad(target.id, target.lock.digits ?? 16);
    else if (state?.heldKeys.length === 1) sendInteraction({ type: "useKey", objectId: target.id, keyId: state.heldKeys[0] });
    else if (state?.heldKeys.length) openKeyPicker(target.id, state.heldKeys);
  }
}

function openPuzzle(title: string, content: HTMLElement) {
  scene?.disable();
  displayMessage(puzzleError, "");
  puzzleTitle.textContent = title;
  puzzleContent.replaceChildren(content);
  if (!puzzle.open) puzzle.showModal();
}

function closePuzzle(capture = true) {
  if (!puzzle.open) return;
  pendingLock = undefined;
  puzzle.close();
  if (page === "play") scene?.enable(capture);
}

function openNote(content: string) {
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = content;
  openPuzzle("Clue", note);
}

function openKeypad(objectId: string, digits: number) {
  pendingLock = objectId;
  const form = document.createElement("form");
  form.className = "keypad";
  const input = document.createElement("input");
  input.type = "text";
  input.inputMode = "numeric";
  input.autocomplete = "off";
  input.maxLength = digits;
  input.setAttribute("aria-label", "Lock code");
  input.addEventListener("input", () => { input.value = input.value.replace(/\D/g, ""); });
  form.append(input);

  const grid = document.createElement("div");
  grid.className = "keypad-grid";
  for (const key of ["1", "2", "3", "4", "5", "6", "7", "8", "9", "Clear", "0", "Delete"]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.textContent = key;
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
  openPuzzle("Code lock", form);
  input.focus();
}

function openKeyPicker(objectId: string, keys: string[]) {
  pendingLock = objectId;
  const actions = document.createElement("div");
  actions.className = "dialog-actions";
  for (const keyId of keys) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = titleFromId(keyId);
    button.addEventListener("click", () => sendInteraction({ type: "useKey", objectId, keyId }));
    actions.append(button);
  }
  openPuzzle("Use a key", actions);
}

function openSessionMenu() {
  if ((page !== "play" && page !== "complete") || puzzle.open || sessionMenu.open) return;
  scene?.disable();
  resumeRoom.textContent = page === "complete" ? "Back" : "Resume room";
  sessionMenu.showModal();
}

function closeSessionMenu() {
  if (!sessionMenu.open) return;
  sessionMenu.close();
  if (page === "play") scene?.enable(true);
}

async function copyValue(field: HTMLInputElement, button: HTMLButtonElement) {
  try {
    await navigator.clipboard.writeText(field.value);
    button.textContent = "Copied";
    window.setTimeout(() => { button.textContent = "Copy"; }, 1700);
  } catch {
    field.focus();
    field.select();
  }
}

lobbyForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = playerName.value.trim();
  if (!name) {
    displayMessage(lobbyError, "Enter a display name.");
    playerName.focus();
    return;
  }
  const choice = (event.submitter as HTMLButtonElement | null)?.value;
  if (choice === "join" || (!choice && joinCode.value.trim())) {
    const code = joinCode.value.trim().toUpperCase();
    if (!code) {
      displayMessage(lobbyError, "Enter the join code.");
      joinCode.focus();
      return;
    }
    connect({ type: "join", code, name });
  } else if (roomSelect.value) {
    connect({ type: "create", roomId: roomSelect.value, name });
  }
});

joinCode.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  lobbyForm.requestSubmit(joinButton);
});
enter.addEventListener("click", enterRoom);
retry.addEventListener("click", () => { if (lastHandshake) connect(lastHandshake); });
element("close-puzzle").addEventListener("click", () => closePuzzle());
puzzle.addEventListener("cancel", (event) => { event.preventDefault(); closePuzzle(); });
sessionButton.addEventListener("click", openSessionMenu);
resumeRoom.addEventListener("click", closeSessionMenu);
sessionMenu.addEventListener("cancel", (event) => { event.preventDefault(); closeSessionMenu(); });
element<HTMLButtonElement>("copy-code").addEventListener("click", (event) => {
  void copyValue(shareCode, event.currentTarget as HTMLButtonElement);
});
element<HTMLButtonElement>("copy-link").addEventListener("click", (event) => {
  void copyValue(rejoinLink, event.currentTarget as HTMLButtonElement);
});
element("leave-room").addEventListener("click", () => returnToLobby());
element("save-completed-link").addEventListener("click", openSessionMenu);
element("leave-completed").addEventListener("click", () => returnToLobby());
loadScreen.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && page === "retry") returnToLobby();
});

void loadRooms();
const token = new URLSearchParams(window.location.hash.slice(1)).get("rejoin");
if (token) connect({ type: "resume", token });
