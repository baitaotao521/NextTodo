// The local copy of a user's data. See `docs/web.md#数据`: the base is what the server confirmed,
// the outbox holds changes made here that it has not confirmed yet, and the view is the base with
// the outbox applied, which is what the app shows.

import { v7 as uuidv7 } from "uuid";
import type { AttachmentId } from "../api/types/AttachmentId";
import type { Completion } from "../api/types/Completion";
import type { Effect } from "../api/types/Effect";
import type { ErrorBody } from "../api/types/ErrorBody";
import type { LogEntry } from "../api/types/LogEntry";
import type { Mutation } from "../api/types/Mutation";
import type { MutationId } from "../api/types/MutationId";
import type { Op } from "../api/types/Op";
import type { Device } from "../api/types/Device";
import type { Plugin } from "../api/types/Plugin";
import type { PluginId } from "../api/types/PluginId";
import type { RunId } from "../api/types/RunId";
import type { Prefs } from "../api/types/Prefs";
import type { SeqSnapshot } from "../api/types/SeqSnapshot";
import type { Task } from "../api/types/Task";
import { type Base, type Data, Rejected, apply, copy, completionKey, fromSnapshot, hiddenIn, lastDone, localOf, replay, toSnapshot } from "../domain/apply";
import { Board, before, cmp, nowOf, shown } from "../domain/board";

/** A change made here, with when it was made, so that applying it again gives the same times. */
export interface Pending {
  mutation: Mutation;
  at: number;
}

/** What is kept between visits. */
export interface Saved {
  seq: number;
  base: Base;
  outbox: Pending[];
  /** Recent changes by mutation, oldest first, for undoing them here before the server has: what each did, the
   * plugin that made it, if one did, and where in what it did what went on in plugins' hidden folders is. */
  log: [MutationId, Effect[], PluginId | null, number[]][];
}

/** What the server confirmed, as this copy has it: what is saved but the outbox, which is saved by
 * the changes that join and leave it. */
export type Copy = Omit<Saved, "outbox">;

export interface View {
  /** What the user sees: without plugins' hidden folders (docs/design/plugins/folders.md). */
  board: Board;
  /** All of it, those folders too: for the plugins. */
  all: Base;
  /** Changes in the outbox that cannot be applied here; they wait for the server's verdict. */
  stuck: Set<MutationId>;
  /** How many changes the server has not confirmed yet. */
  pending: number;
  /** How many times the copy came anew from the server whole, the changes in it not told of one by one. */
  fresh: number;
}

export interface Hooks {
  /** Saves the copy, and the changes that `queued` joined the outbox and `settled` left it: those
   * the server confirmed or turned down. Every change that arrives settles, also one queued in
   * another tab. Resolves once written, true, or failed to be. */
  save(copy: Copy, queued: Pending[], settled: MutationId[]): Promise<boolean>;
  send(m: Mutation): void;
  /** Whether the files of the attachments `m` adds are on the server. */
  uploaded(m: Mutation): boolean;
  /** A change waits for its files to be uploaded; or, `missing`, the server has not got them after
   * all, to be uploaded again, `uploaded` saying no from now on until they are (docs/web.md#附件). */
  awaiting(m: Mutation, missing: boolean): void;
  rejected(m: Mutation, e: ErrorBody): void;
  /** A change made here left the outbox without the server taking it: turned down, as heard here or in
   * another tab, or withdrawn here. */
  dropped(m: Mutation): void;
  /** Changes that arrived from elsewhere: other devices, or agents with a token. */
  arrived(entries: LogEntry[]): void;
  /** Changes of the outbox the server confirmed, once they have left the saved outbox too. */
  confirmed(ms: Mutation[]): void;
}

/** How many recent changes are kept for undo. */
const LOG_SIZE = 200;

export class Store {
  private readonly base: Data;
  private seq: number;
  private outbox: Pending[];
  private readonly log: Map<MutationId, { effects: Effect[]; plugin: PluginId | null; hidden: number[] }>;
  /** Effects of the outbox changes, as last applied. */
  private local = new Map<MutationId, Effect[]>();
  /** Where in what each change made here by a plugin did what went on in plugins' hidden folders is. */
  private localHidden = new Map<MutationId, number[]>();
  /** Changes made here that are not saved yet, and so not sent. */
  private readonly saving = new Set<MutationId>();
  /** The changes made in runs of plugins' actions not settled yet, by run. */
  private readonly inRuns = new Map<RunId, MutationId[]>();
  /** Changes handed to `send` since the connection last caught up. */
  private released = new Set<MutationId>();
  /** The last save asked for: saves are written in turn, so this one is the last to be. */
  private lastSave = Promise.resolve(true);
  /** Changes made here that the server turned down, or this device withdrew. */
  private readonly turnedDown = new Set<MutationId>();
  private view!: View;
  private data!: Data;
  private readonly listeners = new Set<() => void>();
  private readonly hearing = new Set<(entries: LogEntry[], before: Base, after: Base) => void>();
  private fresh = 0;

  constructor(
    /** Whose data this is. */
    private readonly me: string,
    saved: Saved,
    private readonly hooks: Hooks,
  ) {
    this.base = fromSnapshot(saved.base);
    this.seq = saved.seq;
    this.outbox = saved.outbox;
    this.log = new Map(saved.log.map(([id, effects, plugin, hidden]) => [id, { effects, plugin, hidden }]));
    this.recompute();
  }

  static empty(): Saved {
    return { seq: 0, base: { folders: [], tasks: [], dependencies: [], completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs: {}, devices: [], plugins: [], plugin_data: [], plugin_badges: [], plugin_marks: [], reminder_handles: [] }, outbox: [], log: [] };
  }

  /** Calls `f` with the changes the server tells of, made here or anywhere else, once the copy has them: without what
   * went on in plugins' hidden folders, and not at all with what went on only there; and with the server's data
   * before and after them, without this copy's changes still on their way. */
  hear = (f: (entries: LogEntry[], before: Base, after: Base) => void) => {
    this.hearing.add(f);
    return () => void this.hearing.delete(f);
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getView = () => this.view;

  /** Whether the changes made so far are written on this device, once they are or writing them failed. */
  saved = () => this.lastSave;

  /** Where change `id`, made here, stands with the server. */
  standing(id: MutationId): "waiting" | "confirmed" | "turned down" {
    if (this.outbox.some((p) => p.mutation.id === id)) return "waiting";
    return this.turnedDown.has(id) ? "turned down" : "confirmed";
  }

  /** Moves the view on as a task's start comes, what starts then can be done, or back as the clock is
   * turned back past one; and on a new day (docs/design/dates.md#可做时间). */
  tick = () => {
    const now = nowOf(new Date());
    const { board, all } = this.view;
    // By the user's day and time, not the moment: a start comes or goes again also as the clock or the
    // time zone is turned back. Of plugins' hidden folders too, which plugins see the states of.
    const crossed = all.tasks.some(
      (t) => t.done_at === null && t.start !== null && before(board.now, t.start, t.start_time) !== before(now, t.start, t.start_time),
    );
    if (!crossed && now.today === board.now.today) return;
    this.recompute();
    for (const listener of this.listeners) listener();
  };

  /** The sequence number of the base: everything up to it is in. */
  get since() {
    return this.seq;
  }

  /** Changes saved and still waiting for the server that can go now, in the order they were made.
   * One with files, adding attachments or saving into one, goes once they are uploaded, and those after
   * it once the server has it: should its files be missing there, it goes again, still before them. */
  get unconfirmed(): Mutation[] {
    return this.sendable().ready;
  }

  /** What can go now, and the change waiting for its files, if any. */
  private sendable(): { ready: Mutation[]; waiting?: Mutation } {
    const ready: Mutation[] = [];
    for (const { mutation: m } of this.outbox) {
      if (this.saving.has(m.id)) continue;
      if (!m.ops.some((op) => op.op === "attachment.add" || op.op === "attachment.save")) {
        ready.push(m);
        continue;
      }
      if (!this.hooks.uploaded(m)) return { ready, waiting: m };
      ready.push(m);
      break;
    }
    return { ready };
  }

  /** The connection has caught up: everything still unconfirmed that can go goes again. */
  connected() {
    this.released = new Set();
    this.flush();
  }

  /** Sends what can go and has not been sent on this connection: after a change is saved, its files
   * uploaded, or one it waited for confirmed. */
  flush = () => {
    const { ready, waiting } = this.sendable();
    for (const m of ready) {
      if (this.released.has(m.id)) continue;
      this.released.add(m.id);
      this.hooks.send(m);
    }
    if (waiting) this.hooks.awaiting(waiting, false);
  };

  /** Makes a change here at once and queues it for the server. Throws `Rejected` when it cannot
   * apply, in which case nothing is queued. `plugin` made it, through `nt.apply`. Made in `run` of a plugin's action
   * for an agent, it is answered once this stands with the server (`settled`); the server hears of the run only
   * with `plugin`, to say whose run it was. */
  commit(ops: Op[], plugin?: PluginId, run?: RunId): { id: MutationId; effects: Effect[] } {
    const now = new Date();
    const made = { id: after(this.outbox), ops, ...(this.countsDays(ops) && nowOf(now)), ...(plugin && { plugin }), ...(plugin && run && { run }) };
    const pending = { mutation: made, at: now.getTime() };
    const cx = this.context(pending);
    const undid: MutationId[] = [];
    const lastDone = (t: Task, record: (c: Completion) => Completion | undefined) => {
      const id = cx.lastDone(t, record);
      if (id) undid.push(id);
      return id;
    };
    const effects = apply(copy(this.data), ops, { ...cx, lastDone });
    // What `completion.undo` takes back is settled as it is made, as `undo`: applied again after changes from
    // elsewhere, it would take back another time.
    let n = 0;
    made.ops = ops.map((op) => (op.op === "completion.undo" ? { op: "undo", mutation: undid[n++] } : op));
    this.outbox.push(pending);
    // Sent once saved: a tab that hears of it from the server takes it out of the saved outbox,
    // which only works if it is there by then.
    const { id } = pending.mutation;
    this.saving.add(id);
    void this.changed([pending]).then(() => {
      this.saving.delete(id);
      this.flush();
    });
    if (run) this.inRuns.set(run, [...(this.inRuns.get(run) ?? []), id]);
    return { id, effects };
  }

  /** Once the changes made here in run `run` stand with the server: whether it took them all. */
  settled(run: RunId): Promise<boolean> {
    const made = this.inRuns.get(run) ?? [];
    this.inRuns.delete(run);
    return new Promise((resolve) => {
      const check = () => {
        const stand = made.map((id) => this.standing(id));
        if (stand.includes("waiting")) return;
        off();
        resolve(!stand.includes("turned down"));
      };
      const off = this.subscribe(check);
      check();
    });
  }

  /** Takes in changes made on this device without the page, by the Android widget and reminders, or by
   * another tab that closed, that the server may not have yet: they join the outbox in the order made,
   * as if made here, and are sent once saved (docs/android.md#原生发出的改动). One the copy has
   * already, or knows was turned down, is left out; one sent twice the server takes once. */
  adopt(mutations: Mutation[]) {
    const fresh = mutations
      .filter((m) => !this.log.has(m.id) && !this.turnedDown.has(m.id) && !this.outbox.some((p) => p.mutation.id === m.id))
      .map((mutation) => ({ mutation, at: madeAt(mutation.id) }));
    if (!fresh.length) return;
    this.outbox = [...this.outbox, ...fresh].sort((a, b) => cmp(a.mutation.id, b.mutation.id));
    for (const p of fresh) this.saving.add(p.mutation.id);
    void this.changed(fresh).then(() => {
      for (const p of fresh) this.saving.delete(p.mutation.id);
      this.flush();
    });
  }

  /** The change this copy knows of whose undoing, by `plugin` or the user, takes back the last time task `t` was
   * done (`lastDone`), of those before `before`, applied again after the changes the server took first; its records
   * as `record` has them. */
  lastDone(
    t: Task,
    before?: MutationId,
    plugin?: PluginId,
    record = (c: Completion) => this.data.completions.get(completionKey(c)),
  ): MutationId | undefined {
    const pending = this.outbox.map((p) => p.mutation.id);
    const at = before === undefined ? -1 : pending.indexOf(before);
    // A change stuck in the outbox has no effects here yet.
    const ids = [...this.log.keys(), ...(at < 0 ? pending : pending.slice(0, at))];
    // As undoing leaves them.
    const unseen = (id: MutationId) => {
      const by = this.pluginOf(id);
      return by && by.plugin !== plugin ? by.hidden : [];
    };
    return lastDone(ids.map((id) => [id, this.effectsOf(id) ?? []]), t, unseen, record);
  }

  /** The change still to be confirmed that made attachment `id` as it is, adding it, bringing it back or
   * giving it another file, if any: the server has it so once it has that change. */
  madeBy(id: AttachmentId): MutationId | undefined {
    return this.outbox
      .map((p) => p.mutation.id)
      .findLast((m) => this.local.get(m)?.some((e) => e.kind === "attachment" && e.after?.id === id && e.before?.file !== e.after.file));
  }

  /** What a change did, as far as this copy knows. */
  effectsOf = (id: MutationId): Effect[] | undefined => this.log.get(id)?.effects ?? this.local.get(id);

  /** The plugin that made a change, if one did, as far as this copy knows, and what of it went on in hidden folders. */
  private pluginOf = (id: MutationId): { plugin: PluginId; hidden: number[] } | null => {
    const logged = this.log.get(id);
    if (logged) return logged.plugin === null ? null : { plugin: logged.plugin, hidden: logged.hidden };
    const plugin = this.outbox.find((p) => p.mutation.id === id)?.mutation.plugin;
    return plugin ? { plugin, hidden: this.localHidden.get(id) ?? [] } : null;
  };

  /** Changes from the server, in order, up to `seq`, and on connecting the account's settings, devices
   * and plugins as of it. */
  receive(entries: LogEntry[], seq: number, { prefs, devices, plugins }: { prefs?: Prefs; devices?: Device[]; plugins?: Plugin[] } = {}) {
    const mine = new Set(this.outbox.map((p) => p.mutation.id));
    const arrived = new Set(entries.map((e) => e.id));
    const before = toSnapshot(this.base);
    for (const e of entries) {
      replay(this.base, e.effects);
      this.remember(e.id, e.effects, e.plugin, e.hidden ?? []);
    }
    if (prefs) this.base.prefs = prefs;
    if (devices) this.base.devices = new Map(devices.map((d) => [d.id, d]));
    if (plugins) this.base.plugins = new Map(plugins.map((p) => [p.id, p]));
    this.seq = seq;
    const confirmed = this.outbox.filter((p) => arrived.has(p.mutation.id)).map((p) => p.mutation);
    this.outbox = this.outbox.filter((p) => !arrived.has(p.mutation.id));
    void this.changed([], [...arrived]).then(() => {
      if (confirmed.length) this.hooks.confirmed(confirmed);
    });
    // Told without what went on in plugins' hidden folders, and not at all of what went on only there.
    const shown = entries.flatMap(({ hidden = [], ...e }) =>
      hidden.length && hidden.length === e.effects.length ? [] : [{ ...e, effects: e.effects.filter((_, i) => !hidden.includes(i)) }],
    );
    const others = shown.filter((e) => !mine.has(e.id));
    if (others.length) this.hooks.arrived(others);
    if (shown.length) for (const f of this.hearing) f(shown, before, toSnapshot(this.base));
    this.flush();
  }

  /** The server has a change, as of `seq`. Usually the change itself arrives next as `changes`,
   * which moves it into the base. But a base that already includes `seq` (downloaded afresh, or
   * merged from another tab's copy) has it already, and it won't arrive again: drop it here. */
  acked(id: MutationId, seq: number) {
    const pending = this.outbox.find((p) => p.mutation.id === id);
    if (seq > this.seq || !pending) return;
    this.outbox = this.outbox.filter((p) => p !== pending);
    void this.changed([], [id]).then(() => this.hooks.confirmed([pending.mutation]));
    this.flush();
  }

  /** The server turned a change down: drop it, which takes its effect out of the view. One whose
   * attachments' files it is missing stays, to go again once they are uploaded again. */
  reject(id: MutationId, error: ErrorBody) {
    const pending = this.outbox.find((p) => p.mutation.id === id);
    if (!pending) return;
    if (error.code === "file_missing") {
      this.released.delete(id);
      this.hooks.awaiting(pending.mutation, true);
      return;
    }
    this.outbox = this.outbox.filter((p) => p !== pending);
    this.turnedDown.add(id);
    void this.changed([], [id]);
    this.hooks.dropped(pending.mutation);
    this.hooks.rejected(pending.mutation, error);
    this.flush();
  }

  /** Another tab heard the server turn a change down, or this device withdrew it: drop it here too,
   * without telling again. Resolves once that is saved. */
  drop(id: MutationId): Promise<boolean> {
    // Also one not here: another tab may hand it over yet.
    this.turnedDown.add(id);
    const pending = this.outbox.find((p) => p.mutation.id === id);
    if (!pending) return Promise.resolve(true);
    this.outbox = this.outbox.filter((p) => p !== pending);
    const saved = this.changed([], [id]);
    this.hooks.dropped(pending.mutation);
    this.flush();
    return saved;
  }

  /** The outbox's changes, in order: those adding attachments are what the files to upload are for. */
  get queued(): Mutation[] {
    return this.outbox.map((p) => p.mutation);
  }

  /** A fresh copy of everything from the server; changes not yet confirmed stay queued. */
  resync(snapshot: Omit<SeqSnapshot, "prefs" | "devices"> & Partial<Pick<SeqSnapshot, "prefs" | "devices">>) {
    Object.assign(this.base, fromSnapshot(snapshot));
    this.seq = snapshot.seq;
    this.log.clear();
    this.fresh++;
    void this.changed();
  }

  private context(p: Pending) {
    return { me: this.me, plugin: p.mutation.plugin, now: p.at, local: localOf(p.mutation, p.at), effectsOf: this.effectsOf, effectsAfter: this.effectsAfter, pluginOf: this.pluginOf,
      lastDone: (t: Task, record: (c: Completion) => Completion | undefined) => this.lastDone(t, p.mutation.id, p.mutation.plugin, record) };
  }

  /** Whether a change is to say the day and time it is made: where a due date may count from them
   * (docs/design/dates.md#前置完成后的截止), or a completion record's new day must not be after it. Not
   * otherwise, as a server older than that turns down every change that does. */
  private countsDays(ops: Op[]): boolean {
    return (
      ops.some((op) => op.op === "completion.update" || ((op.op === "task.create" || op.op === "task.update") && op.due_after)) ||
      [...this.data.tasks.values()].some((t) => t.due_after)
    );
  }

  /** What the changes after `id` did: those confirmed, then those made here and applied so far. */
  private effectsAfter = (id: MutationId): Effect[][] => {
    const known = [...[...this.log].map(([id, { effects }]): [MutationId, Effect[]] => [id, effects]), ...this.local];
    return known.slice(known.findIndex(([k]) => k === id) + 1).map(([, effects]) => effects);
  };

  private remember(id: MutationId, effects: Effect[], plugin: PluginId | null, hidden: number[]) {
    this.log.delete(id);
    this.log.set(id, { effects, plugin, hidden });
    if (this.log.size > LOG_SIZE) this.log.delete(this.log.keys().next().value!);
  }

  private changed(queued: Pending[] = [], settled: MutationId[] = []): Promise<boolean> {
    this.recompute();
    const saved = (this.lastSave = this.hooks.save({ seq: this.seq, base: toSnapshot(this.base), log: [...this.log].map(([id, { effects, plugin, hidden }]) => [id, effects, plugin, hidden]) }, queued, settled));
    for (const listener of this.listeners) listener();
    return saved;
  }

  private recompute() {
    const d = copy(this.base);
    const stuck = new Set<MutationId>();
    this.local = new Map();
    this.localHidden = new Map();
    for (const p of this.outbox) {
      try {
        const effects = apply(d, p.mutation.ops, this.context(p));
        this.local.set(p.mutation.id, effects);
        if (p.mutation.plugin) this.localHidden.set(p.mutation.id, hiddenIn(d, effects));
      } catch (e) {
        if (!(e instanceof Rejected)) throw e;
        stuck.add(p.mutation.id);
      }
    }
    this.data = d;
    const all = toSnapshot(d);
    this.view = { board: new Board(shown(all), nowOf(new Date()), this.me), all, stuck, pending: this.outbox.length, fresh: this.fresh };
  }
}

/** When a change was made: a UUIDv7 starts with the time in milliseconds. */
const madeAt = (id: MutationId) => parseInt(id.slice(0, 8) + id.slice(9, 13), 16);

/** An id for a change made after those `queued`, which the page reads in id order when it opens
 * again: kept past the last change's time, in case the clock has gone back since, as it may have
 * when the page opened. */
function after(queued: Pending[]): MutationId {
  const last = queued.at(-1)?.mutation.id;
  return uuidv7({ msecs: Math.max(Date.now(), last ? madeAt(last) + 1 : 0) });
}
