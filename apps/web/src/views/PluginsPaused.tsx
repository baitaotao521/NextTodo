// The banner saying loading plugins is paused on this device (docs/ui/plugins.md#暂停加载): by the address, or
// after some did not run as they should, with turning those off here and going on.

import { usePaused, resume } from "../plugins/safety";
import { enabling, turned } from "../domain/plugins";
import { thisDevice, thisKind } from "../devices";
import { tr } from "../i18n";
import { useView } from "../session";
import { installedName, useEnable } from "./plugin-switches";

export function PluginsPaused() {
  const paused = usePaused();
  const { board } = useView();
  const enable = useEnable();
  if (!paused || paused.by === "checking") return null;
  if (paused.by === "url") {
    return (
      <div className="banner remind">
        <span>{tr("已按网址暂停加载插件")}</span>
      </div>
    );
  }
  const names = paused.plugins.map((id) => {
    const k = board.snapshot.plugins.find((p) => p.id === id)?.package;
    return k ? installedName(k.manifest) : id;
  });
  const off = () => {
    for (const id of paused.plugins) enable(id, turned(enabling(board.snapshot.plugins, id), thisDevice(board.me), thisKind, board.snapshot.devices ?? [], false));
    resume();
  };
  return (
    <div className="banner remind">
      <span>
        {tr("上次插件未能正常运行，已暂停加载插件")}
        <br />
        <small>{names.join(tr("、"))}</small>
      </span>
      <button className="text-btn" onClick={off}>
        {names.length > 1 ? tr("全部停用") : tr("停用", { context: "plugin" })}
      </button>
      <button className="text-btn" onClick={resume}>
        {tr("恢复", { context: "pause" })}
      </button>
    </div>
  );
}
