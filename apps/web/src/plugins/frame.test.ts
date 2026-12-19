import { expect, test } from "vitest";
import { policy } from "./frame";

// The desktop app's bridge on Windows is at http://ipc.localhost, and Tauri's script is in a plugin's frame there
// (docs/design/plugins/runtime.md): no frame may connect over HTTP, whatever sites it names.
test("a frame connects over HTTPS and WSS only", () => {
  for (const network of [[], ["ipc.localhost"], ["*"], ["api.example.com"]]) {
    const connect = policy(network).split("; ").find((d) => d.startsWith("connect-src "))!;
    expect(connect.split(" ").slice(1).filter((s) => s !== "'none'" && !/^(https|wss):/.test(s))).toEqual([]);
  }
});
