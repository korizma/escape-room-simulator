import assert from "node:assert/strict";
import { test } from "node:test";
import { RecentSessionController } from "../src/client/recent-session-controller.js";
import type { RecentSession } from "../src/client/recent-sessions.js";

class FakeElement extends EventTarget {
  hidden = false;
  open = false;
  disabled = false;
  textContent = "";
  className = "";
  type = "";
  returnValue = "";
  dataset: Record<string, string> = {};
  children: FakeElement[] = [];
  attributes = new Map<string, string>();
  classList = { add: () => undefined, remove: () => undefined };
  append(...children: FakeElement[]) { this.children.push(...children); }
  replaceChildren(...children: FakeElement[]) { this.children = children; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
    super.addEventListener(type, listener, options);
  }
  focus() { (globalThis as { document?: { activeElement: FakeElement } }).document!.activeElement = this; }
  showModal() { this.open = true; }
  close(value = "") { this.returnValue = value; this.open = false; this.dispatchEvent(new Event("close")); }
  querySelectorAll<T extends FakeElement>(selector: string): T[] {
    const result: FakeElement[] = [];
    const visit = (node: FakeElement) => { if (selector === "button" && node.tagName === "BUTTON") result.push(node); node.children.forEach(visit); };
    this.children.forEach(visit); return result as T[];
  }
  constructor(readonly tagName = "DIV") { super(); }
}

class FakeButton extends FakeElement { constructor() { super("BUTTON"); } }
class FakeSocket extends EventTarget {
  static pending: FakeSocket[] = [];
  static hostResult: boolean | null = true;
  closed = false;
  request?: { type: string; tokens?: string[]; token?: string };
  constructor() { super(); FakeSocket.pending.push(this); }
  send(raw: string) {
    this.request = JSON.parse(raw);
    if (this.request.type === "recentSessionHosts") {
      queueMicrotask(() => this.respond({ type: "recentSessionHosts", hosts: this.request!.tokens!.map(() => FakeSocket.hostResult) }));
    }
  }
  close() { this.closed = true; }
  respond(message: unknown) { this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(message) })); }
  open() { this.dispatchEvent(new Event("open")); }
}

const session: RecentSession = { token: "a".repeat(32), roomId: "library", code: "ABC123", playerName: "Ari", lastOpened: 1 };

function setup(openSocket: () => WebSocket = () => new FakeSocket() as unknown as WebSocket) {
  const documentLike = Object.assign(new EventTarget(), {
    activeElement: new FakeElement(),
    createElement: (tag: string) => tag === "button" ? new FakeButton() : new FakeElement(tag.toUpperCase()),
  });
  Object.assign(globalThis, {
    document: documentLike,
    HTMLButtonElement: FakeButton,
    window: { setTimeout, clearTimeout },
  });
  const section = new FakeElement(); const list = new FakeElement(); const dialog = new FakeElement("DIALOG");
  const room = new FakeElement(); const code = new FakeElement(); const cancelButton = new FakeButton();
  const fallback = new FakeElement("INPUT");
  const forgotten: string[] = []; const errors: string[] = [];
  let sessions = [session]; let active = true;
  const controller = new RecentSessionController({
    section: section as unknown as HTMLElement,
    list: list as unknown as HTMLElement,
    dialog: dialog as unknown as HTMLDialogElement,
    room: room as unknown as HTMLElement,
    code: code as unknown as HTMLElement,
    cancelButton: cancelButton as unknown as HTMLButtonElement,
    focusFallback: fallback as unknown as HTMLElement,
    getSessions: () => sessions,
    forget(token) { forgotten.push(token); sessions = sessions.filter((entry) => entry.token !== token); },
    isActive: () => active,
    resume() {}, reportError(message) { errors.push(message); }, clearError() {},
    openSocket,
    titleFromId: (value) => value,
  });
  return { controller, list, dialog, fallback, forgotten, errors, setActive(value: boolean) { active = value; } };
}

test("leaving the lobby aborts host lookups and ignores late responses", async () => {
  FakeSocket.pending = [];
  FakeSocket.hostResult = true;
  const ui = setup();
  ui.controller.activate();
  const socket = FakeSocket.pending[0]!;
  socket.open();
  ui.setActive(false);
  ui.controller.deactivate();
  assert.equal(socket.closed, true);
  socket.respond({ type: "recentSessionHosts", hosts: [true] });
  await Promise.resolve();
  assert.equal(ui.list.children.length, 1);
  assert.equal(ui.list.children[0]!.children[1]!.children.length, 1, "late lookup did not add delete action");
});

test("deletion cancellation restores focus, successful delete removes the entry and falls back to the name field", async () => {
  FakeSocket.pending = [];
  FakeSocket.hostResult = true;
  const ui = setup();
  ui.controller.activate();
  FakeSocket.pending[0]!.open();
  await Promise.resolve();
  await Promise.resolve();
  let buttons = ui.list.querySelectorAll<FakeButton>("button");
  assert.equal(buttons.length, 2, "host has a delete action");
  buttons[1]!.dispatchEvent(new Event("click"));
  assert.equal((ui.dialog as unknown as FakeElement).open, true);
  (ui.dialog as unknown as FakeElement).close("cancel");
  await Promise.resolve();
  assert.equal((globalThis.document as unknown as { activeElement: FakeElement }).activeElement.dataset.deleteToken, session.token);

  buttons = ui.list.querySelectorAll<FakeButton>("button");
  buttons[1]!.dispatchEvent(new Event("click"));
  (ui.dialog as unknown as FakeElement).close("delete");
  await Promise.resolve();
  const deletion = FakeSocket.pending.at(-1);
  assert.ok(deletion);
  const socketsBeforeDuplicate = FakeSocket.pending.length;
  buttons[1]!.dispatchEvent(new Event("click"));
  assert.equal(FakeSocket.pending.length, socketsBeforeDuplicate, "a second click cannot start another delete while pending");
  deletion!.open();
  assert.equal(deletion!.request?.type, "deleteSession");
  deletion!.respond({ type: "sessionDeleted", code: session.code });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(ui.forgotten, [session.token]);
  assert.equal((globalThis.document as unknown as { activeElement: FakeElement }).activeElement, ui.fallback);
  assert.deepEqual(ui.errors, []);
});

test("ownership false hides delete and null removes an invalid saved token", async () => {
  FakeSocket.pending = [];
  FakeSocket.hostResult = false;
  const nonHost = setup();
  nonHost.controller.activate();
  FakeSocket.pending.at(-1)!.open();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(nonHost.list.querySelectorAll<FakeButton>("button").length, 1);

  FakeSocket.pending = [];
  FakeSocket.hostResult = null;
  const invalid = setup();
  invalid.controller.activate();
  FakeSocket.pending.at(-1)!.open();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(invalid.forgotten, [session.token]);
  assert.equal(invalid.list.children.length, 0);
});

test("late deletion completion after lobby deactivation cannot change saved state or report errors", async () => {
  FakeSocket.pending = [];
  FakeSocket.hostResult = true;
  const ui = setup();
  ui.controller.activate();
  FakeSocket.pending.at(-1)!.open();
  await new Promise((resolve) => setTimeout(resolve, 0));
  ui.list.querySelectorAll<FakeButton>("button")[1]!.dispatchEvent(new Event("click"));
  (ui.dialog as unknown as FakeElement).close("delete");
  await Promise.resolve();
  const deletion = FakeSocket.pending.at(-1)!;
  deletion.open();
  ui.setActive(false);
  ui.controller.deactivate();
  ui.setActive(true);
  ui.controller.activate();
  deletion.respond({ type: "error", message: "late delete failure" });
  deletion.respond({ type: "sessionDeleted", code: session.code });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(ui.forgotten, []);
  assert.deepEqual(ui.errors, []);
  assert.equal(ui.list.children.length, 1);
});

test("synchronous socket creation failure clears the lookup so a later refresh can retry", async () => {
  FakeSocket.pending = [];
  let attempts = 0;
  const ui = setup(() => {
    attempts++;
    if (attempts === 1) throw new Error("socket unavailable");
    return new FakeSocket() as unknown as WebSocket;
  });
  ui.controller.activate();
  await Promise.resolve();
  await Promise.resolve();
  ui.controller.refresh();
  assert.equal(attempts, 2);
  FakeSocket.pending.at(-1)!.open();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
