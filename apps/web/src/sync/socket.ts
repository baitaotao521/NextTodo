// The WebSocket to the server. See `docs/api.md#同步协议` and `docs/web.md#同步`.

import { TIMEOUT_MS, reachable, webLocal } from "../api/http";
import { WorkerSocket } from "../browser/link";
import type { ClientMessage } from "../api/types/ClientMessage";
import type { Mutation } from "../api/types/Mutation";
import type { PluginId } from "../api/types/PluginId";
import type { ServerMessage } from "../api/types/ServerMessage";
import { onServing, runAction, serving } from "../plugins/actions";
import { tr } from "../i18n";
import * as older from "./older";
import type { Store } from "./store";

export type Connection = "connecting" | "online" | "offline";

export interface SocketOptions {
  /** `ws://` or `wss://` URL of `/api/v1/sync`, as of each connection. */
  url(): string;
  /** For apps that sign in with a token; the web app's cookie goes along by itself. */
  token?: string;
  /** Whose local copy this is: the server refuses the connection if someone else is signed in. */
  user: string;
  /** Downloads everything again; called when the server says the local copy is too old. */
  resync(): Promise<void>;
  /** The server no longer accepts the session. */
  signedOut(): void;
  /** Looks for the server somewhere else, as it was not reached at all: whether it is there now, to
   * connect to at once. Tells of its own failures, and answers false. */
  relocate?(): Promise<boolean>;
  status(c: Connection): void;
}

const FIRST_RETRY = 1000;
const LAST_RETRY = 30_000;

export class Socket {
  private ws: WebSocket | WorkerSocket | null = null;
  /** Waiting to connect: until the server may be sent to, or looked for elsewhere. */
  private waiting = false;
  private synced = false;
  private retry = FIRST_RETRY;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  /** Downloading a fresh copy after `resync`; the connection waits for it. */
  private resyncing = false;
  private unserve: (() => void) | undefined;
  /** The plugins this connection told the server their actions run here. */
  private announced: PluginId[] = [];
  /** The page put away or frozen: it runs nothing then, though its connection may stay open, the browser
   * answering the server's pings. */
  private away = false;

  constructor(
    private readonly store: Store,
    private readonly opts: SocketOptions,
  ) {}

  start() {
    addEventListener("online", this.wake);
    document.addEventListener("visibilitychange", this.wake);
    this.unserve = onServing(() => this.serve());
    addEventListener("pagehide", this.leave);
    addEventListener("pageshow", this.back);
    document.addEventListener("freeze", this.leave);
    document.addEventListener("resume", this.back);
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    removeEventListener("online", this.wake);
    document.removeEventListener("visibilitychange", this.wake);
    this.unserve?.();
    removeEventListener("pagehide", this.leave);
    removeEventListener("pageshow", this.back);
    document.removeEventListener("freeze", this.leave);
    document.removeEventListener("resume", this.back);
    this.ws?.close();
  }

  /** Connects anew now, but while connecting already: one connected may have died unseen, as while the
   * computer slept. */
  reconnect() {
    if (this.waiting || this.resyncing || this.stopped) return;
    clearTimeout(this.timer);
    const ws = this.ws;
    this.ws = null;
    this.synced = false;
    ws?.close();
    this.connect();
  }

  /** Sends a change now if connected; otherwise it goes out with the rest after reconnecting. */
  send(m: Mutation) {
    if (this.synced) this.write({ type: "mutate", mutation: m });
  }

  /** Tells the server, connected, which plugins' actions for agents run here now (docs/design/plugins/agent.md):
   * as they change, none at first, which a server from before plugins' actions would take for a wrong message. */
  private serve() {
    const plugins = this.away ? [] : serving().sort();
    if (!this.synced || String(plugins) === String(this.announced)) return;
    this.announced = plugins;
    this.write({ type: "runs", plugins });
  }

  private leave = () => {
    this.away = true;
    this.serve();
  };

  private back = () => {
    this.away = false;
    this.serve();
  };

  /** Back in front, or back online: reconnect now rather than at the next retry. */
  private wake = () => {
    if (document.visibilityState === "visible" && !this.ws && !this.waiting && !this.resyncing && !this.stopped) {
      clearTimeout(this.timer);
      this.connect();
    }
  };

  private connect() {
    this.opts.status("connecting");
    this.waiting = true;
    reachable().then(
      () => {
        this.waiting = false;
        if (!this.stopped) this.open();
      },
      () => {
        this.waiting = false;
        this.retryLater();
      },
    );
  }

  private open() {
    const ws = webLocal ? new WorkerSocket() : new WebSocket(this.opts.url());
    this.ws = ws;
    this.announced = [];
    let opened = false;
    // A server that takes the connection and never answers would keep it connecting for good, the
    // quick add card waiting on it: lost, as a request would be.
    const opening = setTimeout(() => ws.close(), TIMEOUT_MS);
    ws.onopen = () => {
      opened = true;
      clearTimeout(opening);
      this.write({ type: "hello", token: this.opts.token, since: this.store.since, user: this.opts.user });
    };
    ws.onmessage = (e: { data: string }) => this.handle(JSON.parse(e.data) as ServerMessage);
    ws.onclose = () => {
      clearTimeout(opening);
      if (this.ws !== ws) return;
      this.ws = null;
      this.synced = false;
      // Closed by `stop`, it was not lost.
      if (opened || !this.opts.relocate || this.stopped) return this.retryLater();
      this.waiting = true;
      void this.opts.relocate().then((moved) => {
        this.waiting = false;
        if (moved && !this.stopped) this.connect();
        else this.retryLater();
      });
    };
  }

  private retryLater() {
    if (this.stopped) return;
    this.opts.status("offline");
    this.timer = setTimeout(() => this.connect(), this.retry);
    this.retry = Math.min(this.retry * 2, LAST_RETRY);
  }

  private handle(msg: ServerMessage) {
    switch (msg.type) {
      case "changes":
        this.store.receive(
          msg.changes.map((e) => ({ ...e, effects: older.effects(e.effects) })),
          msg.seq,
          { prefs: msg.prefs, devices: msg.devices?.map(older.device), plugins: msg.plugins },
        );
        if (!this.synced) {
          // Caught up: everything still unconfirmed goes again, in order. The server knows the
          // ids, so a change that did arrive before is not applied twice.
          this.synced = true;
          this.retry = FIRST_RETRY;
          this.opts.status("online");
          this.store.connected();
          this.serve();
        }
        return;
      case "ack":
        this.store.acked(msg.id, msg.seq);
        return;
      case "reject":
        this.store.reject(msg.id, msg);
        return;
      case "resync": {
        // The server closes the connection; reconnect from the new copy at once.
        this.ws?.close();
        this.ws = null;
        this.synced = false;
        this.resyncing = true;
        this.opts
          .resync()
          .then(
            () => !this.stopped && this.connect(),
            () => this.retryLater(),
          )
          .finally(() => (this.resyncing = false));
        return;
      }
      case "run": {
        // Answered once the changes made in it stand with the server, which takes no more of them then; on the
        // connection it came on, the only one that answers it.
        const ws = this.ws;
        void runAction(msg.id, msg.plugin, msg.action, msg.args).then(async (ran) => {
          const took = await this.store.settled(msg.id);
          const answer = took || "error" in ran ? ran : { error: { code: "failed" as const, message: tr("插件有改动没有生效，别的可能已经生效：看改动记录确认后再试") } };
          if (this.ws === ws) this.write({ type: "ran", id: msg.id, ...answer });
        });
        return;
      }
      case "error":
        if (msg.code === "unauthenticated") {
          this.stop();
          this.opts.signedOut();
        }
        return;
    }
  }

  private write(msg: ClientMessage) {
    this.ws?.send(JSON.stringify(msg));
  }
}
