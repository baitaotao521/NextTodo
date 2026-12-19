// The releases' notes: told of once after an update, and any one of them from the settings
// (docs/design/updates.md#更新日志).

import { Gift, TrendingUp, Wrench } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { type Release, RELEASES, byKind, seeVersion, unseen } from "../changelog";
import { Select } from "../ui/controls";
import { Modal, RootContext } from "../ui/feedback";
import { Icon } from "../ui/icons";
import { tr } from "../i18n";

/** The most releases told of after an update, before the earlier ones are asked for. */
const MOST = 10;

/** After an update, what changed since the version this device last ran, until the user closes it.
 * Not when the app has been opened from outside, to quick add or to a task: the next time it comes to
 * the front then, which on Android may be long before it is next started. */
export function WhatsNew({ outside }: { outside: boolean }) {
  const [news] = useState(unseen);
  const [open, setOpen] = useState(!!news && !outside);
  const [told, setTold] = useState(false);
  const [earlier, setEarlier] = useState(false);
  // Panels open in the app's root element, there once the main view has first rendered.
  const root = useContext(RootContext);
  useEffect(() => {
    if (!news) seeVersion();
  }, [news]);
  useEffect(() => {
    if (!news || told || outside) return;
    const shown = () => document.visibilityState === "visible" && setOpen(true);
    document.addEventListener("visibilitychange", shown);
    return () => document.removeEventListener("visibilitychange", shown);
  }, [news, told, outside]);
  // Opened from outside meanwhile, it makes way, as dialogs do, to be told of the next time.
  if (outside && open) setOpen(false);
  if (!news || !open || !root) return null;
  const close = () => {
    seeVersion();
    setTold(true);
    setOpen(false);
  };
  const { since, releases } = news;
  const listed = earlier ? releases : releases.slice(0, MOST);
  return (
    <Modal
      title={tr("已更新到 {{WEB_VERSION}}", { WEB_VERSION: import.meta.env.WEB_VERSION })}
      onClose={close}
      wide
      footer={
        <button className="filled-btn" onClick={close}>
          {tr("知道了")}
        </button>
      }
    >
      <p className="release-since">
        {tr("自 {{since}} 以来的更新", { since })}
        {releases.length > 1 && tr(" · {{count}} 个版本", { count: releases.length })}
        {listed.length < releases.length && tr("，列出最新 {{MOST}} 个", { MOST })}
      </p>
      <Changes releases={listed} tagged={releases.length > 1} />
      {listed.length < releases.length && (
        <button className="text-btn earlier" onClick={() => setEarlier(true)}>
          {tr("另有 {{count}} 个更早的版本", { count: releases.length - MOST })}
        </button>
      )}
    </Modal>
  );
}

/** One release's notes, the latest's first, any other picked from all of them. */
export function Changelog({ onClose }: { onClose(): void }) {
  const [version, setVersion] = useState(RELEASES[0].version);
  return (
    <Modal title={tr("更新日志")} onClose={onClose} wide>
      <div className="group settings">
        <Select
          look="row"
          label={tr("版本")}
          items={RELEASES.map((r): [string, string] => [r.version, `${r.version} · ${r.date}`])}
          value={version}
          onChange={setVersion}
        />
      </div>
      <Changes releases={[RELEASES.find((r) => r.version === version)!]} tagged={false} />
    </Modal>
  );
}

/** New features, improvements and fixes. */
const ICONS = [Gift, TrendingUp, Wrench];

/** The changes of `releases` by kind and area, each with its version when `tagged`. */
function Changes({ releases, tagged }: { releases: Release[]; tagged: boolean }) {
  return byKind(releases).map(({ kind, nth, count, areas }) => {
    const of = ICONS[nth];
    return (
      <section key={kind} className="changes">
        <h5>
          {of && <Icon of={of} size={18} />}
          {kind}
          <span>{count}</span>
        </h5>
        {areas.map(({ name, changes }) => (
          <div key={name} className="area">
            {/* Releases before areas: after those of them, under a heading of their own. */}
            {(name || areas.length > 1) && <h6>{name || tr("其他")}</h6>}
            <ul>
              {changes.map((c) => (
                <li key={`${c.version} ${c.text}`}>
                  {c.text}
                  {tagged && <span className="version">{c.version}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    );
  });
}
