// What was copied in another app, with a date or time in it, offered to be added as the desktop app's main
// window comes back to the front (docs/desktop.md#剪贴板里的事项).

import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useEffectEvent } from "react";
import { useLocation } from "wouter";
import { app, desktopOs } from "../api/http";
import { clipboard } from "../desktop";
import { nowOf } from "../domain/board";
import { findDue } from "../domain/when";
import { useKept } from "../kept";
import { useWeekStart } from "../session";
import { opened } from "../ui/back";
import { forUser, useFeedback } from "../ui/feedback";
import { tr } from "../i18n";

/** Kept "off" on this computer, where the clipboard is left alone. */
export const CLIPBOARD_OFFERS = "nexttodo.clipboardOffers";

/** In the desktop app, but on Linux (`src-tauri/src/clipboard.rs`). */
export const offersClipboard = app === "desktop" && desktopOs !== "Linux";

let agreed = "";

/** The text the user agreed to add, for the quick add bar to take, once. */
export function takeAgreed() {
  const text = agreed;
  agreed = "";
  return text;
}

export function ClipboardOffers() {
  const [off] = useKept(CLIPBOARD_OFFERS);
  const { confirm, snack } = useFeedback();
  const [, navigate] = useLocation();
  const weekStart = useWeekStart();
  // `latest`: whether the focus has changed since, or the offers stopped; what is found then comes late.
  const offer = useEffectEvent(async (latest: () => boolean) => {
    const offered = await clipboard.offer();
    // Nor over a dialog or menu, which the question would take the place of, what is written there lost.
    if (!latest() || !offered || opened("dialog")) return;
    if (offered.kind === "text" && !findDue(offered.text, nowOf(new Date()), weekStart)) return;
    const ok = await confirm({
      title: tr("添加剪贴板里的文字？"),
      body:
        offered.kind === "text"
          ? tr("将放进“接下来”的快速添加栏。可在“设置 → 列表和添加”中关闭识别。")
          : tr("剪贴板里的文字像是一项日程，将放进“接下来”的快速添加栏。可在“设置 → 列表和添加”中关闭识别。"),
      detail: offered.kind === "text" ? offered.text.trim() : undefined,
      ok: tr("添加"),
    });
    if (!ok) return;
    // What they were asked about, not what has been copied since, the question left open meanwhile.
    const text = offered.kind === "text" ? offered.text : await clipboard.text(offered.change);
    if (!text) return snack(tr("未读到剪贴板里的文字"));
    agreed = text;
    navigate("/?add&shared");
  });
  useEffect(() => {
    if (off === "off") return;
    const told = (e: unknown) => snack(forUser(tr("读取剪贴板"), e));
    let changes = 0;
    const stop = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      const change = ++changes;
      void (focused ? offer(() => change === changes) : clipboard.mark()).catch(told);
    });
    return () => {
      changes = -1;
      void stop.then((f) => f());
    };
  }, [off, snack]);
  return null;
}
