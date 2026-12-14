// Saving back into attachments what is changed in their files opened on this computer, in the desktop
// app's main window (docs/design/attachments.md#电脑上改了自动存回).

import { useEffect, useRef } from "react";
import { v7 as uuidv7 } from "uuid";
import { accountKey } from "../accounts";
import { ApiError } from "../api/http";
import type { Effect } from "../api/types/Effect";
import type { FileId } from "../api/types/FileId";
import type { MutationId } from "../api/types/MutationId";
import type { Op } from "../api/types/Op";
import { MAX_FILE_SIZE } from "../attach";
import { type Changed, savingBack } from "../desktop";
import { Rejected } from "../domain/apply";
import { conflicted } from "../domain/text";
import { tr } from "../i18n";
import { useSession, useUndo } from "../session";
import { dropFiles } from "../sync/files";
import type { Store } from "../sync/store";
import { forUser, useFeedback } from "../ui/feedback";

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

type AttachmentEffect = Extract<Effect, { kind: "attachment" }>;
type Save = Extract<Op, { op: "attachment.save" }>;

/** What a save did to attachments: put into one, which was there before, or kept beside it as a new one. */
const savedInto = (effects: Effect[]) => effects.find((e): e is AttachmentEffect => e.kind === "attachment");

/** The server's verdict on change `id`, made here: what it did there, or null once turned down. */
function verdict(store: Store, id: MutationId): Promise<Effect[] | null> {
  return new Promise((resolve) => {
    const settled = () => {
      const standing = store.standing(id);
      if (standing === "waiting") return;
      off();
      resolve(standing === "confirmed" ? (store.effectsOf(id) ?? []) : null);
    };
    const off = store.subscribe(settled);
    settled();
  });
}

export function SaveBack() {
  const { user, store, files } = useSession();
  const { snack, committed } = useFeedback();
  // The latest, without listening anew each time.
  const undoNow = useUndo();
  const undo = useRef(undoNow);
  useEffect(() => {
    undo.current = undoNow;
  });
  useEffect(() => {
    const account = accountKey(user.id);
    // Gone with the session: what is under way stops before it saves or says anything, and the app
    // tells the next page of the file again.
    let live = true;
    const failed = (e: unknown) => void (live && snack(forUser(tr("保存附件的改动"), e)));

    /** What was to go into `file`'s place is not saved back: said so, with it on this computer to show. */
    async function left(file: FileId, text: (name: string) => string) {
      const opened = await savingBack.stop(account, file);
      if (!live || !opened) return;
      snack({ text: text(opened.name), action: tr("显示文件"), onAction: () => void savingBack.reveal(account, opened.id).catch(failed), news: true });
    }

    const told = (made: MutationId, e: AttachmentEffect) =>
      snack(
        e.before
          ? { text: tr("已更新附件“{{name}}”", { name: e.before.name }), action: tr("撤销"), onAction: () => undo.current(made), news: true }
          : { text: tr("附件已在别处修改或删除，改动另存为“{{name}}”", { name: e.after!.name }), news: true },
      );

    /** Hears what the server makes of save `made`, told as `here` was: turned down, or done otherwise,
     * changed or deleted elsewhere, or the task gone. Also of one made before the page was loaded again. */
    function heard(made: MutationId, op: Save, here: AttachmentEffect | undefined) {
      void verdict(store, made)
        .then((effects) => {
          if (!live) return;
          if (!effects) return left(op.file, (name) => tr("“{{name}}”的改动未保存", { name }));
          const there = savedInto(effects);
          if (there && !there.before !== !here?.before) told(made, there);
        })
        .catch(failed);
    }
    for (const m of store.queued) for (const op of m.ops) if (op.op === "attachment.save") heard(m.id, op, savedInto(store.effectsOf(m.id) ?? []));

    async function save(c: Changed) {
      if (c.size > MAX_FILE_SIZE) return left(c.file, () => tr("超过 20 MB，改动未保存"));
      const now = new Uint8Array(await savingBack.read(account, c.id));
      // Not to be had to compare, offline and no longer kept here, it is saved back: once too often at
      // worst.
      const was = await files.blob({ file: c.file, type: c.type }).then(
        async (b) => new Uint8Array(await b.arrayBuffer()),
        (e: unknown) => {
          if (!(e instanceof ApiError)) throw e;
        },
      );
      if (!live) return;
      // Only touched.
      if (was && same(was, now)) return savingBack.saved(account, c.id, c.file);
      const file = uuidv7();
      const blob = new Blob([now], { type: c.type });
      await files.keep(file, blob);
      if (!live) return;
      const into = store.getView().board.snapshot.attachments.find((a) => a.file === c.file);
      const op: Save = { op: "attachment.save", file, was: c.file, type: c.type, size: blob.size, task_id: c.task, name: conflicted(into?.name ?? c.name) };
      let made;
      try {
        made = store.commit([op]);
      } catch (e) {
        if (!(e instanceof Rejected)) throw e;
        await dropFiles(user.id, [file]);
        return left(c.file, () => (e.code === "forbidden" ? tr("仅可查看，改动未保存") : e.code === "not_found" ? tr("事项已删除，改动未保存") : e.message));
      }
      committed();
      const here = savedInto(made.effects);
      if (here) told(made.id, here);
      // Once it is kept on this device: else the app tells the next page of it again.
      if (!(await store.saved()) || !live) return;
      await savingBack.saved(account, c.id, file);
      heard(made.id, op, here);
    }

    // One at a time, each file once while it is being saved back: the app tells again of one changed
    // meanwhile.
    const busy = new Set<string>();
    let queue = Promise.resolve();
    const listening = savingBack.listen((c) => {
      if (c.account !== account || busy.has(c.id)) return;
      busy.add(c.id);
      queue = queue
        .then(() => (live ? save(c) : undefined))
        .catch(failed)
        .finally(() => busy.delete(c.id));
    });
    listening.catch(failed);
    return () => {
      live = false;
      void listening.then((stop) => stop());
    };
  }, [user, store, files, snack, committed]);
  return null;
}
