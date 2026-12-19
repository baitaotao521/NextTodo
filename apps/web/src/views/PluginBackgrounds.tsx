// The plugins' backgrounds (docs/design/plugins.md#扩展点): a frame each, not shown, running while NextTodo
// is open and unlocked; in one page or window of the user's on this device at a time, the others taking
// over as it closes. What goes wrong in them is kept for their pages, not said. They start again as the copy comes
// anew whole, the changes in it not told of one by one: as they start, they catch up from the data.

import { useEffect, useState } from "react";
import { logError } from "../plugins/errors";
import { useRunning } from "../plugins/here";
import { PluginFrame } from "../plugins/host";
import { useSession, useView } from "../session";
import { webLocks } from "../sync/locks";

export function PluginBackgrounds() {
  const plugins = useRunning().filter((p) => p.package!.manifest.background);
  const { fresh } = useView();
  const ours = useTurn(plugins.length > 0);
  if (!ours) return null;
  return (
    <div hidden>
      {plugins.map((plugin) => (
        <PluginFrame key={`${plugin.id} ${plugin.package!.file} ${plugin.package!.generation} ${fresh}`} plugin={plugin} at={{ place: "background" }} onError={(message) => logError(plugin.id, message)} />
      ))}
    </div>
  );
}

/** Whether the backgrounds run in this page: once `wanted`, waiting while another page has them. */
function useTurn(wanted: boolean): boolean {
  const { user } = useSession();
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!wanted || !webLocks) return;
    const stop = new AbortController();
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    webLocks
      .request(`nexttodo.pluginBackgrounds ${user.id}`, { signal: stop.signal }, () => {
        setHeld(true);
        return released;
      })
      .catch((e: unknown) => {
        if (!(e instanceof DOMException && e.name === "AbortError")) throw e;
      });
    return () => {
      stop.abort();
      release();
      setHeld(false);
    };
  }, [wanted, user.id]);
  // A page on plain HTTP has no Web Locks to take turns by: each runs them (docs/web.md#经-http-打开).
  return webLocks ? held : wanted;
}
