import type { ClientMessage, ServerMessage } from "../shared/protocol.js";
import type { RecentSession } from "./recent-sessions.js";

type RecentRequest = Extract<ClientMessage, { type: "recentSessionHosts" | "deleteSession" }>;
type RecentResponse = Extract<ServerMessage, { type: "recentSessionHosts" | "sessionDeleted" }>;

export interface RecentSessionControllerOptions {
  section: HTMLElement;
  list: HTMLElement;
  dialog: HTMLDialogElement;
  room: HTMLElement;
  code: HTMLElement;
  cancelButton: HTMLButtonElement;
  focusFallback: HTMLElement;
  getSessions(): RecentSession[];
  forget(token: string): void;
  isActive(): boolean;
  resume(token: string): void;
  reportError(message: string): void;
  clearError(): void;
  openSocket(): WebSocket;
  titleFromId(id: string): string;
}

export class RecentSessionController {
  private readonly options: RecentSessionControllerOptions;
  private readonly hostStatus = new Map<string, boolean>();
  private readonly lookups = new Map<string, AbortController>();
  private readonly requests = new Set<AbortController>();
  private readonly deletions = new Set<string>();
  private active = false;
  private generation = 0;
  private resolveDialog?: (confirmed: boolean) => void;

  constructor(options: RecentSessionControllerOptions) { this.options = options; }

  activate() {
    if (this.active) { this.refresh(); return; }
    this.active = true;
    this.generation++;
    this.refresh();
  }

  deactivate() {
    if (!this.active) return;
    this.active = false;
    this.generation++;
    this.lookups.forEach((controller) => controller.abort());
    this.lookups.clear();
    this.requests.forEach((controller) => controller.abort());
    this.requests.clear();
    if (this.options.dialog.open) this.options.dialog.close("cancel");
    this.resolveDialog?.(false);
    this.resolveDialog = undefined;
  }

  refresh() {
    if (!this.active || !this.options.isActive()) return;
    const entries = this.options.getSessions();
    const focused = document.activeElement instanceof HTMLButtonElement ? document.activeElement.dataset : undefined;
    let restoreFocus: HTMLButtonElement | undefined;
    const rows = entries.map(({ token, roomId, code, playerName }) => {
      const title = this.options.titleFromId(roomId);
      const row = document.createElement("li"); row.className = "recent-entry";
      const details = document.createElement("div");
      const room = document.createElement("strong"); room.textContent = title;
      const info = document.createElement("span"); info.textContent = `${playerName} · ${code}`;
      details.append(room, info);
      const actions = document.createElement("div"); actions.className = "recent-actions";
      const resume = document.createElement("button"); resume.type = "button"; resume.className = "secondary";
      resume.textContent = "Resume"; resume.dataset.resumeToken = token;
      resume.setAttribute("aria-label", `Resume ${title} as ${playerName}, session ${code}`);
      resume.addEventListener("click", () => this.options.resume(token));
      if (token === focused?.resumeToken) restoreFocus = resume;
      actions.append(resume);
      if (this.hostStatus.get(token)) {
        const remove = document.createElement("button"); remove.type = "button"; remove.className = "danger";
        remove.textContent = "Delete session"; remove.disabled = this.deletions.has(token); remove.dataset.deleteToken = token;
        remove.setAttribute("aria-label", `Delete session ${code} for ${title}`);
        remove.addEventListener("click", () => { void this.delete(token, title, code); });
        if (token === focused?.deleteToken) restoreFocus = remove;
        actions.append(remove);
      }
      row.append(details, actions); return row;
    });
    this.options.list.replaceChildren(...rows);
    this.options.section.hidden = rows.length === 0;
    if (this.active && this.options.isActive()) restoreFocus?.focus();
    const unknown = entries.map(({ token }) => token).filter((token) => !this.hostStatus.has(token) && !this.lookups.has(token));
    for (let index = 0; index < unknown.length; index += 100) void this.loadHosts(unknown.slice(index, index + 100));
  }

  clearHostCache() { this.hostStatus.clear(); }

  private request(request: RecentRequest, signal: AbortSignal): Promise<RecentResponse> {
    const connection = this.options.openSocket();
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error, result?: RecentResponse) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        signal.removeEventListener("abort", aborted);
        connection.removeEventListener("open", opened);
        connection.removeEventListener("close", disconnected);
        connection.removeEventListener("message", received);
        connection.close();
        if (error) reject(error); else resolve(result!);
      };
      const aborted = () => finish(new Error("Request cancelled."));
      const disconnected = () => finish(new Error("Couldn’t connect. Try again."));
      const opened = () => { if (!settled) connection.send(JSON.stringify(request)); };
      const received = (event: MessageEvent) => {
        try {
          const message = JSON.parse(event.data as string) as ServerMessage;
          if (message.type === "error") finish(new Error(message.message));
          else if (message.type === "recentSessionHosts" || message.type === "sessionDeleted") finish(undefined, message);
        } catch { finish(new Error("Couldn’t read the server response. Try again.")); }
      };
      const timeout = window.setTimeout(disconnected, 8000);
      signal.addEventListener("abort", aborted, { once: true });
      connection.addEventListener("open", opened);
      connection.addEventListener("close", disconnected);
      connection.addEventListener("message", received);
      if (signal.aborted) aborted();
    });
  }

  forgetDeleted(code: string) {
    for (const session of this.options.getSessions()) if (session.code === code) {
      this.options.forget(session.token);
      this.hostStatus.delete(session.token);
    }
    this.refresh();
  }

  private async loadHosts(tokens: string[]) {
    const generation = this.generation;
    const controller = new AbortController();
    this.requests.add(controller);
    tokens.forEach((token) => this.lookups.set(token, controller));
    try {
      const message = await this.request({ type: "recentSessionHosts", tokens }, controller.signal);
      if (!this.current(generation) || message.type !== "recentSessionHosts") return;
      tokens.forEach((token, index) => {
        const host = message.hosts[index];
        if (host === null) this.options.forget(token);
        else if (host !== undefined) this.hostStatus.set(token, host);
      });
      this.refresh();
    } catch { /* Resume remains available when ownership lookup fails. */ }
    finally {
      this.requests.delete(controller);
      tokens.forEach((token) => { if (this.lookups.get(token) === controller) this.lookups.delete(token); });
    }
  }

  private current(generation: number) { return this.active && this.options.isActive() && generation === this.generation; }

  private focusSession(token: string, generation: number) {
    if (!this.current(generation)) return;
    const buttons = Array.from(this.options.list.querySelectorAll<HTMLButtonElement>("button"));
    (buttons.find((button) => button.dataset.deleteToken === token && !button.disabled)
      ?? buttons.find((button) => !button.disabled)
      ?? this.options.focusFallback).focus();
  }

  private confirm(token: string, title: string, code: string, generation: number): Promise<boolean> {
    if (this.options.dialog.open || !this.current(generation)) return Promise.resolve(false);
    this.options.room.textContent = title; this.options.code.textContent = code;
    this.options.dialog.returnValue = "cancel";
    return new Promise((resolve) => {
      let settled = false;
      const finish = (confirmed: boolean) => {
        if (settled) return;
        settled = true;
        if (this.resolveDialog === finishResolver) this.resolveDialog = undefined;
        if (confirmed || this.current(generation)) this.focusSession(token, generation);
        resolve(confirmed && this.current(generation));
      };
      const finishResolver = (confirmed: boolean) => finish(confirmed);
      this.resolveDialog = finishResolver;
      this.options.dialog.addEventListener("close", () => finish(this.options.dialog.returnValue === "delete"), { once: true });
      this.options.dialog.showModal(); this.options.cancelButton.focus();
    });
  }

  private async delete(token: string, title: string, code: string) {
    if (this.deletions.has(token)) return;
    const generation = this.generation;
    if (!await this.confirm(token, title, code, generation) || !this.current(generation)) return;
    this.deletions.add(token); this.refresh();
    const controller = new AbortController();
    this.requests.add(controller);
    try {
      const message = await this.request({ type: "deleteSession", token }, controller.signal);
      if (!this.current(generation) || message.type !== "sessionDeleted") return;
      this.forgetDeleted(message.code); this.options.clearError();
    } catch (error) {
      if (this.current(generation)) this.options.reportError((error as Error).message);
    } finally {
      this.requests.delete(controller);
      this.deletions.delete(token);
      if (this.current(generation)) { this.refresh(); this.focusSession(token, generation); }
    }
  }
}
