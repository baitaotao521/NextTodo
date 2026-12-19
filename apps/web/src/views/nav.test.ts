import { expect, test } from "vitest";
import { pluginPageUrl, pluginSettingsUrl, pluginUrl } from "./nav";

// What hands out the app, the server and each app's own, takes an address whose last segment has a dot for a file
// (docs/web.md#部署); a plugin's repository's name may have one.
test("no address of a plugin's ends in a segment with a dot", () => {
  const id = "someone/todo.plus";
  for (const url of [pluginUrl(id), pluginSettingsUrl(id), pluginPageUrl(id, "main")]) expect(url.split("/").at(-1)).not.toContain(".");
});
